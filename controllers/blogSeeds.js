const defaultBlogs = [
  ['pdf-label-stock-import', 'PDF Label Upload: Stock Import Without Mistakes'],
  ['sku-wise-profit-tracking', 'SKU Wise Profit Tracking for Marketplace Sellers'],
  ['combo-product-stock-management', 'Combo Product Stock Management Made Simple'],
  ['meesho-gst-reconciliation', 'Meesho GST Reconciliation Checklist'],
  ['flipkart-settlement-errors', 'Flipkart Settlement Errors Sellers Should Check'],
  ['amazon-return-costs', 'Amazon Return Costs and Real Margin'],
  ['platform-wise-pricing', 'Platform Wise Software Pricing for Sellers'],
  ['product-stock-upload-sheet', 'How to Use Product Stock Upload Sheets'],
  ['gst-billing-plan-renewal', 'GST Billing and Plan Renewal Guide'],
  ['inventory-alerts-ecommerce', 'Inventory Alerts for Ecommerce Sellers'],
  ['gstr-1-b2cs-marketplace-guide', 'GSTR-1 B2CS Guide for Marketplace Sellers'],
  ['settlement-fee-reconciliation', 'Settlement Fee Reconciliation Step by Step'],
  ['return-rto-profit-loss', 'Return and RTO Profit Loss Tracking'],
  ['marketplace-gst-invoice-checklist', 'Marketplace GST Invoice Checklist'],
  ['seller-dashboard-daily-routine', 'Daily Dashboard Routine for Ecommerce Sellers'],
];

const contentFor = (title) => `
  <h2>${title}</h2>
  <p>This AVH GROUP guide is ready as default editable blog content. Admin can update this article from the blog panel using the rich text editor.</p>
  <p>Add marketplace examples, GST notes, upload screenshots, tables, and seller instructions before publishing final content.</p>
  <ul>
    <li>Keep the title clear and searchable.</li>
    <li>Add practical examples for Amazon, Flipkart, Meesho, and Shopsy sellers.</li>
    <li>Publish only after the content is ready.</li>
  </ul>
`;

const seedDefaultBlogs = async (q, db) => {
  for (const [slug, title] of defaultBlogs) {
    await q(
      `INSERT IGNORE INTO \`${db}\`.\`blogs\`
        (title, slug, excerpt, content, status, createdate, updatedate)
       VALUES (?, ?, ?, ?, 'published', NOW(), NOW())`,
      [
        title,
        slug,
        `${title} - editable AVH GROUP guide for ecommerce sellers.`,
        contentFor(title),
      ]
    );
  }
};

module.exports = { defaultBlogs, seedDefaultBlogs };
