const PDFDocument = require('pdfkit');

const money = (value) => Number(value || 0).toLocaleString('en-IN', {
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
});

const dateOnly = (value) => {
  if (!value) return '-';
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? '-' : date.toLocaleDateString('en-IN');
};

const daysUsed = (start, end) => {
  if (!start) return 0;
  const startDate = new Date(start);
  if (Number.isNaN(startDate.getTime())) return 0;
  const endDate = end ? new Date(end) : new Date();
  const today = new Date();
  const upto = Number.isNaN(endDate.getTime()) || endDate > today ? today : endDate;
  startDate.setHours(0, 0, 0, 0);
  upto.setHours(0, 0, 0, 0);
  return Math.max(Math.floor((upto - startDate) / 86400000) + 1, 0);
};

const collectPdf = (doc) => new Promise((resolve, reject) => {
  const chunks = [];
  doc.on('data', (chunk) => chunks.push(chunk));
  doc.on('end', () => resolve(Buffer.concat(chunks)));
  doc.on('error', reject);
});

const drawText = (doc, text, x, y, options = {}) => {
  doc.font(options.bold ? 'Helvetica-Bold' : 'Helvetica')
    .fontSize(options.size || 9)
    .fillColor(options.color || '#111827')
    .text(String(text ?? ''), x, y, options);
};

const drawTableHeader = (doc, y) => {
  doc.rect(40, y, 515, 22).fill('#0057FF');
  drawText(doc, 'Sl.', 48, y + 7, { color: '#FFFFFF', bold: true, size: 8, width: 26 });
  drawText(doc, 'Description', 78, y + 7, { color: '#FFFFFF', bold: true, size: 8, width: 210 });
  drawText(doc, 'Qty', 300, y + 7, { color: '#FFFFFF', bold: true, size: 8, width: 35, align: 'right' });
  drawText(doc, 'Days', 348, y + 7, { color: '#FFFFFF', bold: true, size: 8, width: 45, align: 'right' });
  drawText(doc, 'Rate', 408, y + 7, { color: '#FFFFFF', bold: true, size: 8, width: 60, align: 'right' });
  drawText(doc, 'Amount', 486, y + 7, { color: '#FFFFFF', bold: true, size: 8, width: 60, align: 'right' });
};

const createBillingInvoicePdf = async ({
  title = 'AVH GROUP GST Bill',
  sellerGst = 'XYZ5678HUITY',
  customer = {},
  rows = [],
  generatedAt = new Date(),
}) => {
  const doc = new PDFDocument({ size: 'A4', margin: 40 });
  const done = collectPdf(doc);
  const invoiceNo = rows.length === 1 ? `INV-${String(rows[0].id).padStart(5, '0')}` : `INV-${Date.now()}`;
  const first = rows[0] || {};
  const total = rows.reduce((sum, row) => sum + Number(row.plan_price || row.amount || 0), 0);

  drawText(doc, title, 250, 30, { bold: true, size: 18, align: 'center', width: 120 });
  drawText(doc, 'AVH GROUP', 40, 58, { bold: true, size: 12 });
  drawText(doc, `GST: ${sellerGst}`, 40, 75, { size: 9 });
  drawText(doc, 'Seller ERP and billing services', 40, 90, { size: 9 });

  doc.rect(485, 58, 18, 18).fill('#00A676');
  doc.rect(503, 58, 18, 18).fill('#FF4D4F');
  doc.rect(494, 76, 18, 18).fill('#0057FF');
  drawText(doc, 'Logo', 465, 100, { bold: true, size: 24, color: '#555555', width: 90, align: 'right' });

  doc.moveTo(40, 128).lineTo(555, 128).strokeColor('#D1D5DB').stroke();
  drawText(doc, 'Bill To', 40, 142, { bold: true, size: 10 });
  drawText(doc, customer.business_name || customer.user_name || '-', 40, 160, { bold: true, size: 9 });
  drawText(doc, customer.user_name || '-', 40, 174, { size: 9 });
  drawText(doc, customer.email || '-', 40, 188, { size: 9 });
  drawText(doc, customer.phone || '-', 40, 202, { size: 9 });
  drawText(doc, `GST: ${customer.gst_id || '-'}`, 40, 216, { size: 9 });

  drawText(doc, 'Invoice No :', 360, 142, { bold: true, size: 9 });
  drawText(doc, invoiceNo, 485, 142, { bold: true, size: 9, width: 70, align: 'right' });
  drawText(doc, 'Invoice Date :', 360, 160, { bold: true, size: 9 });
  drawText(doc, dateOnly(generatedAt), 485, 160, { size: 9, width: 70, align: 'right' });
  drawText(doc, 'Billing Start :', 360, 178, { bold: true, size: 9 });
  drawText(doc, dateOnly(first.plan_start), 485, 178, { size: 9, width: 70, align: 'right' });
  drawText(doc, 'Billing End :', 360, 196, { bold: true, size: 9 });
  drawText(doc, dateOnly(first.plan_end), 485, 196, { size: 9, width: 70, align: 'right' });

  let y = 250;
  drawTableHeader(doc, y);
  y += 22;
  rows.forEach((row, index) => {
    if (y > 680) {
      doc.addPage();
      y = 60;
      drawTableHeader(doc, y);
      y += 22;
    }
    const amount = Number(row.plan_price || row.amount || 0);
    doc.rect(40, y, 515, 24).fill(index % 2 ? '#FFFFFF' : '#F8FAFC');
    drawText(doc, index + 1, 48, y + 7, { size: 8, width: 26 });
    drawText(doc, row.plan_name || row.description || 'Plan Renewal', 78, y + 7, { size: 8, width: 210 });
    drawText(doc, row.qty || 1, 300, y + 7, { size: 8, width: 35, align: 'right' });
    drawText(doc, daysUsed(row.plan_start, row.plan_end), 348, y + 7, { size: 8, width: 45, align: 'right' });
    drawText(doc, `Rs. ${money(amount)}`, 408, y + 7, { size: 8, width: 60, align: 'right' });
    drawText(doc, `Rs. ${money(amount)}`, 486, y + 7, { size: 8, width: 60, align: 'right' });
    y += 24;
  });

  y += 18;
  drawText(doc, 'Payment Instructions', 40, y, { bold: true, size: 9 });
  drawText(doc, 'Pay renewal amount as per AVH GROUP billing terms.', 40, y + 16, { size: 8, color: '#4B5563' });
  drawText(doc, 'Subtotal', 380, y, { bold: true, size: 9 });
  drawText(doc, `Rs. ${money(total)}`, 485, y, { bold: true, size: 9, width: 70, align: 'right' });
  drawText(doc, 'Total', 380, y + 22, { bold: true, size: 10 });
  drawText(doc, `Rs. ${money(total)}`, 485, y + 22, { bold: true, size: 10, width: 70, align: 'right' });
  drawText(doc, 'Balance Due', 380, y + 44, { bold: true, size: 9 });
  drawText(doc, `Rs. ${money(total)}`, 485, y + 44, { bold: true, size: 9, width: 70, align: 'right' });

  drawText(doc, 'AVH GROUP', 392, y + 98, { bold: true, size: 20, color: '#111827', width: 130, align: 'center' });
  doc.moveTo(395, y + 126).lineTo(520, y + 126).strokeColor('#111827').stroke();
  drawText(doc, 'Authorized Signatory', 405, y + 132, { bold: true, size: 8, width: 120, align: 'center' });

  doc.end();
  return done;
};

module.exports = { createBillingInvoicePdf, daysUsed, dateOnly, money };
