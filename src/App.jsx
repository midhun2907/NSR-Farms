import React, { useState, useEffect, useMemo, useRef } from 'react';
import {
  supabase,
  mapWageToDb,
  mapWageFromDb,
  mapCocoaToDb,
  mapCocoaFromDb,
  mapExpenseToDb,
  mapExpenseFromDb,
  mapEmployeeToDb,
  mapEmployeeFromDb,
  mapContractToDb,
  mapContractFromDb,
} from './supabaseClient.js';

// ============================================================================
// UTILITY, INDIAN NUMBER FORMATTING & FINANCIAL YEAR (JUNE - MAY) HELPERS
// ============================================================================
const getTodayISO = () => {
  const d = new Date();
  const tzOffset = d.getTimezoneOffset() * 60000;
  return new Date(d.getTime() - tzOffset).toISOString().split('T')[0];
};

const getFYFromDate = (dateStr) => {
  if (!dateStr) return 'FY 2026-27';
  const [yStr, mStr] = dateStr.split('-');
  const year = parseInt(yStr, 10);
  const month = parseInt(mStr, 10);
  const startYear = month >= 6 ? year : year - 1;
  const endYearShort = String((startYear + 1) % 100).padStart(2, '0');
  return `FY ${startYear}-${endYearShort}`;
};

const formatDateDisplay = (dateStr) => {
  if (!dateStr) return '—';
  const parts = dateStr.split('-');
  if (parts.length !== 3) return dateStr;
  const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  return `${parts[2]}-${months[parseInt(parts[1], 10) - 1]}-${parts[0]}`;
};

const formatCurrency = (val) => {
  const num = Number(val) || 0;
  return '₹' + num.toLocaleString('en-IN', { maximumFractionDigits: 2 });
};

const formatPdfCurrency = (val) => {
  const num = Number(val) || 0;
  return 'Rs. ' + num.toLocaleString('en-IN', { maximumFractionDigits: 2 });
};

// Indian comma-separated input helpers (e.g., 300000 -> "3,00,000")
const formatIndianInput = (val, allowDecimal = false) => {
  if (val === '' || val === null || val === undefined) return '';
  const raw = String(val).replace(/,/g, '');
  if (!raw) return '';
  if (allowDecimal) {
    const parts = raw.split('.');
    const intDigits = parts[0].replace(/\D/g, '');
    const formattedInt = intDigits
      ? Number(intDigits).toLocaleString('en-IN')
      : parts[0] === '' && parts.length > 1
      ? '0'
      : '';
    if (parts.length > 1) {
      const decDigits = parts[1].replace(/\D/g, '').slice(0, 2);
      return `${formattedInt}.${decDigits}`;
    }
    return formattedInt;
  }
  const digits = raw.replace(/\D/g, '');
  return digits ? Number(digits).toLocaleString('en-IN') : '';
};

const parseIndianNumber = (val) => {
  if (val === '' || val === null || val === undefined) return 0;
  const cleaned = String(val).replace(/,/g, '').trim();
  const num = Number(cleaned);
  return Number.isFinite(num) ? num : 0;
};

const addOneYear = (dateStr) => {
  if (!dateStr) return '';
  const [y, m, d] = dateStr.split('-').map(Number);
  const dt = new Date(y + 1, m - 1, d);
  const tzOffset = dt.getTimezoneOffset() * 60000;
  return new Date(dt.getTime() - tzOffset).toISOString().split('T')[0];
};

const calcDaysBetween = (startStr, endStr) => {
  if (!startStr || !endStr) return 0;
  const d1 = new Date(startStr + 'T00:00:00');
  const d2 = new Date(endStr + 'T00:00:00');
  return Math.round((d2 - d1) / 86400000);
};

const downloadCSV = (filename, headers, rows) => {
  const escapeCell = (val) => `"${String(val ?? '').replace(/"/g, '""')}"`;
  const csvContent =
    '\uFEFF' +
    [headers.map(escapeCell).join(','), ...rows.map((r) => r.map(escapeCell).join(','))].join('\n');
  const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.setAttribute('download', filename);
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
};

// Styled Multi-Page A4 Vector PDF Report Generator (Emerald Theme, Grid Borders & Proportional Columns)
const downloadPDFReportFile = ({ filename, title, subtitle, summary, columns, rows }) => {
  const sanitizeAscii = (str) =>
    String(str ?? '')
      .replace(/₹/g, 'Rs. ')
      .replace(/→/g, '->')
      .replace(/—|–/g, '-')
      .replace(/•/g, '*')
      .replace(/[^ -~]/g, ' ');

  const escapePdfText = (str) =>
    sanitizeAscii(str).replace(/\\/g, '\\\\').replace(/\(/g, '\\(').replace(/\)/g, '\\)');

  const pageWidth = 595;
  const pageHeight = 842;
  const marginX = 32;
  const contentWidth = pageWidth - marginX * 2;

  const rawWeights = columns.map((col, cIdx) => {
    const headerLen = sanitizeAscii(col).length;
    const maxCellLen = rows.reduce((mx, r) => Math.max(mx, sanitizeAscii(r[cIdx]).length), 0);
    const desired = Math.max(headerLen, Math.min(maxCellLen, 34), 8);
    const lower = String(col).toLowerCase();
    if (lower.includes('date')) return Math.max(desired, 13);
    if (lower.includes('status')) return Math.max(desired, 11);
    if (lower.includes('total') || lower.includes('amount') || lower.includes('qty') || lower.includes('rate'))
      return Math.max(desired, 13);
    return Math.max(desired, 18);
  });
  const totalWeight = rawWeights.reduce((a, b) => a + b, 0) || 1;
  const colWidths = rawWeights.map((w) => (w / totalWeight) * contentWidth);

  const fitTextToWidth = (text, widthPt, fontSize = 8) => {
    const clean = sanitizeAscii(text).trim();
    const avgCharWidth = fontSize * 0.53;
    const maxChars = Math.max(4, Math.floor((widthPt - 10) / avgCharWidth));
    if (clean.length <= maxChars) return clean;
    return clean.slice(0, Math.max(1, maxChars - 2)) + '..';
  };

  const wrapCellLines = (text, widthPt, fontSize = 8) => {
    const clean = sanitizeAscii(text).trim();
    if (!clean) return ['-'];
    const avgCharWidth = fontSize * 0.52;
    const maxChars = Math.max(6, Math.floor((widthPt - 10) / avgCharWidth));
    if (clean.length <= maxChars) return [clean];
    const words = clean.split(/\s+/);
    const out = [];
    let current = '';
    for (const w of words) {
      const candidate = current ? `${current} ${w}` : w;
      if (candidate.length <= maxChars) {
        current = candidate;
      } else {
        if (current) out.push(current);
        current = w.length > maxChars ? w.slice(0, maxChars - 2) + '..' : w;
        if (out.length === 2) break;
      }
    }
    if (current && out.length < 2) out.push(current);
    return out.length > 0 ? out : [fitTextToWidth(clean, widthPt, fontSize)];
  };

  const rowsPerPage = 18;
  const pageChunks = [];
  if (rows.length === 0) {
    pageChunks.push([]);
  } else {
    for (let i = 0; i < rows.length; i += rowsPerPage) {
      pageChunks.push(rows.slice(i, i + rowsPerPage));
    }
  }

  const objects = [];
  const addObj = (body) => {
    objects.push(body);
    return objects.length;
  };

  const catalogId = addObj('');
  const pagesId = addObj('');
  const fontRegularId = addObj('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>');
  const fontBoldId = addObj('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold >>');

  const pageIds = [];

  pageChunks.forEach((chunk, pageIdx) => {
    const ops = [];

    ops.push('0.024 0.373 0.275 rg');
    ops.push(`${marginX} ${pageHeight - 84} ${contentWidth} 52 re f`);

    ops.push('0.851 0.467 0.024 rg');
    ops.push(`${marginX} ${pageHeight - 87} ${contentWidth} 3 re f`);

    ops.push('1 1 1 rg');
    ops.push('BT');
    ops.push('/F2 13 Tf');
    ops.push(`${marginX + 14} ${pageHeight - 54} Td`);
    ops.push(`(${escapePdfText(title.toUpperCase())}) Tj`);
    ops.push('ET');

    ops.push('0.82 0.96 0.90 rg');
    ops.push('BT');
    ops.push('/F1 8.5 Tf');
    ops.push(`${marginX + 14} ${pageHeight - 71} Td`);
    ops.push(`(NSR FARMS DIGITAL LEDGER  |  Generated: ${escapePdfText(formatDateDisplay(getTodayISO()))}) Tj`);
    ops.push('ET');

    let cursorY = pageHeight - 102;
    if (subtitle || summary) {
      const boxHeight = subtitle && summary ? 42 : 26;
      ops.push('0.945 0.961 0.976 rg');
      ops.push('0.796 0.835 0.882 RG');
      ops.push('0.7 w');
      ops.push(`${marginX} ${cursorY - boxHeight} ${contentWidth} ${boxHeight} re B`);

      let textY = cursorY - 15;
      if (subtitle) {
        ops.push('0.20 0.25 0.33 rg');
        ops.push(`BT /F1 8.5 Tf ${marginX + 10} ${textY} Td (${escapePdfText(subtitle)}) Tj ET`);
        textY -= 16;
      }
      if (summary) {
        ops.push('0.024 0.373 0.275 rg');
        ops.push(`BT /F2 9 Tf ${marginX + 10} ${textY} Td (${escapePdfText(summary)}) Tj ET`);
      }
      cursorY -= boxHeight + 12;
    }

    const headerHeight = 26;
    ops.push('0.075 0.306 0.290 rg');
    ops.push(`${marginX} ${cursorY - headerHeight} ${contentWidth} ${headerHeight} re f`);

    let colX = marginX;
    columns.forEach((col, cIdx) => {
      const w = colWidths[cIdx];
      const headerLabel = fitTextToWidth(col, w, 8.5);
      ops.push('1 1 1 rg');
      ops.push(`BT /F2 8.5 Tf ${colX + 6} ${cursorY - 17} Td (${escapePdfText(headerLabel)}) Tj ET`);
      if (cIdx > 0) {
        ops.push('0.20 0.48 0.45 RG');
        ops.push('0.5 w');
        ops.push(`${colX} ${cursorY - headerHeight} m ${colX} ${cursorY} l S`);
      }
      colX += w;
    });
    cursorY -= headerHeight;

    if (chunk.length === 0) {
      const emptyH = 30;
      ops.push('0.98 0.99 1 rg');
      ops.push('0.80 0.84 0.88 RG');
      ops.push('0.6 w');
      ops.push(`${marginX} ${cursorY - emptyH} ${contentWidth} ${emptyH} re B`);
      ops.push('0.39 0.45 0.55 rg');
      ops.push(`BT /F1 9 Tf ${marginX + 12} ${cursorY - 19} Td (No records found for selected filters.) Tj ET`);
      cursorY -= emptyH;
    } else {
      chunk.forEach((rowCells, rIdx) => {
        const wrappedPerCol = columns.map((_, cIdx) => wrapCellLines(rowCells[cIdx], colWidths[cIdx], 8));
        const maxLines = Math.max(1, ...wrappedPerCol.map((arr) => arr.length));
        const rowHeight = maxLines === 1 ? 23 : 32;

        if (rIdx % 2 === 1) {
          ops.push('0.965 0.980 0.973 rg');
        } else {
          ops.push('1 1 1 rg');
        }
        ops.push('0.82 0.86 0.90 RG');
        ops.push('0.5 w');
        ops.push(`${marginX} ${cursorY - rowHeight} ${contentWidth} ${rowHeight} re B`);

        let cellX = marginX;
        columns.forEach((col, cIdx) => {
          const w = colWidths[cIdx];
          const cellLines = wrappedPerCol[cIdx];
          const colLower = String(col).toLowerCase();
          const rawVal = String(rowCells[cIdx] ?? '').trim();

          if (cIdx > 0) {
            ops.push('0.86 0.89 0.92 RG');
            ops.push('0.4 w');
            ops.push(`${cellX} ${cursorY - rowHeight} m ${cellX} ${cursorY} l S`);
          }

          let fontRef = '/F1';
          let rgb = '0.12 0.16 0.23';
          if (colLower.includes('total') || colLower.includes('amount')) {
            fontRef = '/F2';
            rgb = '0.024 0.373 0.275';
          } else if (colLower.includes('status')) {
            fontRef = '/F2';
            if (rawVal.toLowerCase() === 'paid' || rawVal.toLowerCase() === 'received') {
              rgb = '0.020 0.471 0.341';
            } else if (rawVal.toLowerCase() === 'pending') {
              rgb = '0.706 0.325 0.035';
            }
          }

          ops.push(`${rgb} rg`);
          cellLines.forEach((lnText, lIdx) => {
            const lineY = maxLines === 1 ? cursorY - 15 : cursorY - 12 - lIdx * 11;
            ops.push(`BT ${fontRef} 8 Tf ${cellX + 6} ${lineY} Td (${escapePdfText(lnText)}) Tj ET`);
          });

          cellX += w;
        });

        cursorY -= rowHeight;
      });
    }

    ops.push('0.82 0.86 0.90 RG');
    ops.push('0.5 w');
    ops.push(`${marginX} 42 m ${marginX + contentWidth} 42 l S`);
    ops.push('0.39 0.45 0.55 rg');
    ops.push(
      `BT /F1 8 Tf ${marginX} 29 Td (NSR Farms Management System  -  Confidential Farm Ledger) Tj ET`
    );
    ops.push(
      `BT /F2 8 Tf ${pageWidth - marginX - 65} 29 Td (Page ${pageIdx + 1} of ${pageChunks.length}) Tj ET`
    );

    const streamStr = ops.join('\n');
    const contentId = addObj(`<< /Length ${streamStr.length} >>
stream
${streamStr}
endstream`);
    const pageId = addObj(
      `<< /Type /Page /Parent ${pagesId} 0 R /MediaBox [0 0 ${pageWidth} ${pageHeight}] /Resources << /Font << /F1 ${fontRegularId} 0 R /F2 ${fontBoldId} 0 R >> >> /Contents ${contentId} 0 R >>`
    );
    pageIds.push(pageId);
  });

  objects[pagesId - 1] = `<< /Type /Pages /Kids [${pageIds.map((id) => `${id} 0 R`).join(' ')}] /Count ${pageIds.length} >>`;
  objects[catalogId - 1] = `<< /Type /Catalog /Pages ${pagesId} 0 R >>`;

  let pdf = '%PDF-1.4\n';
  const offsets = [0];
  objects.forEach((obj, idx) => {
    offsets.push(pdf.length);
    pdf += `${idx + 1} 0 obj
${obj}
endobj
`;
  });

  const xrefStart = pdf.length;
  pdf += `xref
0 ${objects.length + 1}
`;
  pdf += '0000000000 65535 f \n';
  for (let i = 1; i <= objects.length; i++) {
    pdf += `${String(offsets[i]).padStart(10, '0')} 00000 n 
`;
  }
  pdf += `trailer
<< /Size ${objects.length + 1} /Root ${catalogId} 0 R >>
startxref
${xrefStart}
%%EOF`;

  const blob = new Blob([pdf], { type: 'application/pdf' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename || 'NSR_Farms_Report.pdf';
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
};

// ============================================================================
// DEFAULT SEED DATA
// ============================================================================
const DEFAULT_FIELDS = [
  'Cocoa Field',
  'Coconut Field',
  'Oil Palm Field',
  'Paddy Field',
  'General / Common',
];

const DEFAULT_WAGE_CATEGORIES = [
  'Harvesting',
  'Pod Breaking',
  'Pruning & Weeding',
  'Spraying & Fertilizing',
  'Irrigation & Canal Work',
  'Loading & Transport',
];

const DEFAULT_SELLERS = [
  'Mondelez / Cadbury Collection Center',
  'Campco Cocoa Procurement',
  'Vijaya Cocoa Traders (Eluru)',
  'Sri Lakshmi Agri Exports',
];

const DEFAULT_FARM_EXP_CATS = [
  'Fertilizers & Micronutrients',
  'Pesticides & Foliar Sprays (Alika)',
  'Tractor Diesel & Maintenance',
  'Drip & Sprayer Spare Parts',
  'Fermentation & Drying Supplies',
  'Electricity & Pump Repairs',
];

const DEFAULT_HOME_EXP_CATS = [
  'Groceries & Provisions',
  'Electricity & Utility Bills',
  'Medical & Healthcare',
  'School & Family',
  'Household Maintenance',
  'Travel & Fuel',
];

const INITIAL_WAGES = [
  {
    id: 'w-101',
    date: '2026-11-24',
    menField: 'Cocoa Field',
    menCount: 4,
    menDesc: 'Ripe cocoa pod harvesting & basket collection',
    menCategory: 'Harvesting',
    menRate: 600,
    womenField: 'Cocoa Field',
    womenCount: 5,
    womenDesc: 'Pod breaking & wet bean extraction into crates',
    womenCategory: 'Pod Breaking',
    womenRate: 400,
    status: 'Pending',
  },
  {
    id: 'w-102',
    date: '2026-11-18',
    menField: 'Oil Palm Field',
    menCount: 3,
    menDesc: 'Structural frond pruning & basin cleaning',
    menCategory: 'Pruning & Weeding',
    menRate: 650,
    womenField: 'Coconut Field',
    womenCount: 4,
    womenDesc: 'Dry husk collection & ring weeding around palms',
    womenCategory: 'Pruning & Weeding',
    womenRate: 400,
    status: 'Paid',
  },
];

const SAMPLE_RECEIPT_SVG =
  'data:image/svg+xml;utf8,' +
  encodeURIComponent(
    `<svg xmlns="http://www.w3.org/2000/svg" width="420" height="260" viewBox="0 0 420 260">
      <rect width="420" height="260" fill="#f8fafc" stroke="#cbd5e1" stroke-width="2"/>
      <rect x="20" y="20" width="380" height="44" rx="6" fill="#065f46"/>
      <text x="36" y="48" fill="#ffffff" font-family="sans-serif" font-size="16" font-weight="bold">WEIGHBRIDGE &amp; MOISTURE SLIP #WB-884</text>
      <text x="36" y="95" fill="#1e293b" font-family="monospace" font-size="14">Seller: Campco Cocoa Procurement</text>
      <text x="36" y="122" fill="#1e293b" font-family="monospace" font-size="14">Net Dry Beans: 420.00 Kgs (Grade A)</text>
      <text x="36" y="149" fill="#1e293b" font-family="monospace" font-size="14">Moisture: 6.8% | Bean Count: 96/100g</text>
      <text x="36" y="176" fill="#047857" font-family="monospace" font-size="15" font-weight="bold">Rate: Rs. 580/kg | Total: Rs. 2,43,600</text>
      <text x="36" y="220" fill="#64748b" font-family="sans-serif" font-size="12">Verified Digital Slip • NSR Farms Attachment</text>
    </svg>`
  );

const INITIAL_COCOA_SALES = [
  {
    id: 'c-201',
    date: '2026-11-20',
    qtyKg: 420,
    ratePerKg: 580,
    seller: 'Campco Cocoa Procurement',
    notes: 'Fermented & sun-dried Grade A beans (Moisture 6.8%)',
    image: SAMPLE_RECEIPT_SVG,
  },
];

const INITIAL_EXPENSES = [
  {
    id: 'e-301',
    folder: 'farm',
    date: '2026-11-15',
    field: 'Cocoa Field',
    category: 'Pesticides & Foliar Sprays (Alika)',
    description: 'Alika formulation & micronutrients for 200L sprayer drums',
    amount: 8450,
    image: SAMPLE_RECEIPT_SVG,
  },
  {
    id: 'e-303',
    folder: 'home',
    date: '2026-11-22',
    field: '',
    category: 'Groceries & Provisions',
    description: 'Monthly household provisions & staples',
    amount: 7850,
    image: '',
  },
];

const INITIAL_EMPLOYEES = [
  {
    id: 'emp-401',
    name: 'Rambabu K.',
    phone: '9848012345',
    sameWhatsapp: true,
    whatsappPhone: '9848012345',
    doj: '2026-06-01',
    yearlySalary: 180000,
    role: 'Permanent Orchard Supervisor & Tractor Operator',
    salaryLogs: [
      {
        id: 'sal-1',
        date: '2026-08-05',
        amount: 30000,
        reason: 'Bi-monthly salary disbursal (Jun-Jul)',
      },
    ],
    absenceLogs: [
      {
        id: 'abs-1',
        firstAbsentDate: '2026-11-18',
        returnDate: '2026-11-28',
        days: 10,
        reason: 'Family wedding in native village',
      },
    ],
  },
];

const INITIAL_CONTRACTS = [
  {
    id: 'con-501',
    title: 'Nalladipuram Coconut Orchard Lease (~650 Trees)',
    field: 'Coconut Field',
    village: 'Nalladipuram',
    assetCount: '~650 Coconut Trees',
    ownerName: 'Neerukonda Midhun Ram Prasad',
    lesseeName: 'Dosala Siva Gangadhar',
    lesseeVillage: 'Khandavalli',
    lesseePhone: '9577256999',
    signedDate: '2026-07-11',
    startDate: '2026-09-01',
    endDate: '2028-09-01',
    harvestCutoffDate: '2028-08-01',
    termsNotes:
      '2-Year Coconut Lease (~650 trees at Nalladipuram). Harvest window: 01-09-2026 to 01-09-2028. Strictly no coconut harvesting permitted during the final 1 month (after 01-08-2028). Per back-page endorsement dated 11-07-2026, Year 1 full amount of ₹6,00,000 was paid as a single lump sum on 11-07-2026.',
    installments: [
      {
        id: 'inst-1',
        yearLabel: 'Year 1',
        installmentLabel: 'Full Year 1 Lump Sum (Endorsed)',
        dueDate: '2026-07-11',
        amount: 600000,
        status: 'Paid',
        paidDate: '2026-07-11',
        remarks: 'Paid ₹6,00,000 in full as a single installment on 11-07-2026 (signed back-page note)',
      },
      {
        id: 'inst-2',
        yearLabel: 'Year 2',
        installmentLabel: 'Year 2 - 1st Installment',
        dueDate: '2027-08-01',
        amount: 400000,
        status: 'Pending',
        paidDate: '',
        remarks: 'Scheduled per signed agreement',
      },
      {
        id: 'inst-3',
        yearLabel: 'Year 2',
        installmentLabel: 'Year 2 - 2nd Installment',
        dueDate: '2028-02-01',
        amount: 250000,
        status: 'Pending',
        paidDate: '',
        remarks: 'Final Year 2 balance installment',
      },
    ],
    frontImage: '',
    backImage: '',
  },
];

// ============================================================================
// ERROR BOUNDARY
// ============================================================================
class ErrorBoundary extends React.Component {
  constructor(props) {
    super(props);
    this.state = { hasError: false, errorMsg: '' };
  }
  static getDerivedStateFromError(error) {
    return { hasError: true, errorMsg: error?.message || 'Unexpected rendering error' };
  }
  render() {
    if (this.state.hasError) {
      return (
        <div className="min-h-screen flex items-center justify-center bg-slate-100 p-4">
          <div className="bg-white rounded-2xl shadow-lg p-6 max-w-sm w-full text-center border border-rose-200">
            <h2 className="text-lg font-bold text-rose-700 mb-2">Something went wrong</h2>
            <p className="text-xs text-slate-600 mb-4">{this.state.errorMsg}</p>
            <button
              onClick={() => window.location.reload()}
              className="px-4 py-2 bg-emerald-700 text-white rounded-xl text-sm font-semibold"
            >
              Reload NSR Farms
            </button>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}

// ============================================================================
// MAIN APPLICATION
// ============================================================================
export default function App() {
  const today = getTodayISO();
  const currentDefaultFY = getFYFromDate(today);

  const [activeTab, setActiveTab] = useState('dashboard');
  const [selectedFY, setSelectedFY] = useState(currentDefaultFY);

  const [fields, setFields] = useState(() => {
    try {
      return JSON.parse(localStorage.getItem('nsr_fields')) || DEFAULT_FIELDS;
    } catch {
      return DEFAULT_FIELDS;
    }
  });

  const [wageCategories, setWageCategories] = useState(() => {
    try {
      return JSON.parse(localStorage.getItem('nsr_wage_cats')) || DEFAULT_WAGE_CATEGORIES;
    } catch {
      return DEFAULT_WAGE_CATEGORIES;
    }
  });

  const [sellers, setSellers] = useState(() => {
    try {
      return JSON.parse(localStorage.getItem('nsr_sellers')) || DEFAULT_SELLERS;
    } catch {
      return DEFAULT_SELLERS;
    }
  });

  const [farmExpCats, setFarmExpCats] = useState(() => {
    try {
      return JSON.parse(localStorage.getItem('nsr_farm_exp_cats')) || DEFAULT_FARM_EXP_CATS;
    } catch {
      return DEFAULT_FARM_EXP_CATS;
    }
  });

  const [homeExpCats, setHomeExpCats] = useState(() => {
    try {
      return JSON.parse(localStorage.getItem('nsr_home_exp_cats')) || DEFAULT_HOME_EXP_CATS;
    } catch {
      return DEFAULT_HOME_EXP_CATS;
    }
  });

  const [wages, setWages] = useState(() => {
    try {
      return JSON.parse(localStorage.getItem('nsr_wages')) || INITIAL_WAGES;
    } catch {
      return INITIAL_WAGES;
    }
  });

  const [cocoaSales, setCocoaSales] = useState(() => {
    try {
      return JSON.parse(localStorage.getItem('nsr_cocoa_sales')) || INITIAL_COCOA_SALES;
    } catch {
      return INITIAL_COCOA_SALES;
    }
  });

  const [expenses, setExpenses] = useState(() => {
    try {
      return JSON.parse(localStorage.getItem('nsr_expenses')) || INITIAL_EXPENSES;
    } catch {
      return INITIAL_EXPENSES;
    }
  });

  const [employees, setEmployees] = useState(() => {
    try {
      return JSON.parse(localStorage.getItem('nsr_employees')) || INITIAL_EMPLOYEES;
    } catch {
      return INITIAL_EMPLOYEES;
    }
  });

  const [contracts, setContracts] = useState(() => {
    try {
      return JSON.parse(localStorage.getItem('nsr_contracts')) || INITIAL_CONTRACTS;
    } catch {
      return INITIAL_CONTRACTS;
    }
  });

  const [lightboxImage, setLightboxImage] = useState(null);
  const [pdfModal, setPdfModal] = useState(null);
  const [messageModal, setMessageModal] = useState(null);
  const [syncStatus, setSyncStatus] = useState(supabase ? 'connecting' : 'offline');
  const [cloudRefreshKey, setCloudRefreshKey] = useState(0);
  const isHydratingRef = useRef(Boolean(supabase));
  const cloudReadyRef = useRef({
    wages: false,
    cocoa: false,
    expenses: false,
    employees: false,
    contracts: false,
    settings: false,
  });
  const prevIdsRef = useRef({ wages: [], cocoa: [], expenses: [], employees: [], contracts: [] });
  // Snapshot of the exact rows last confirmed by Supabase. Sync writes only diffs.
  const cloudSnapshotRef = useRef({
    wages: new Map(), cocoa: new Map(), expenses: new Map(),
    employees: new Map(), contracts: new Map(),
  });
  const syncInFlightRef = useRef(false);
  const syncPendingRef = useRef(false);
  const [syncCycle, setSyncCycle] = useState(0);

  const forceCloudRefresh = () => {
    if (!supabase) {
      setSyncStatus('offline');
      return;
    }
    // Prevent stale local data from being uploaded while the cloud snapshot loads.
    isHydratingRef.current = true;
    cloudReadyRef.current = {
      wages: false,
      cocoa: false,
      expenses: false,
      employees: false,
      contracts: false,
      settings: false,
    };
    setSyncStatus('syncing');
    setCloudRefreshKey((value) => value + 1);
  };
  const deleteFromSupabase = async (table, id, keyName) => {
    if (!supabase) {
      setSyncStatus('offline');
      return;
    }

    // Remove this ID from the pending-diff baseline immediately so the
    // background upsert cannot re-create a row while the delete is in flight.
    prevIdsRef.current[keyName] = (prevIdsRef.current[keyName] || []).filter((x) => x !== id);

    try {
      setSyncStatus('syncing');

      // Request the deleted ID back. A successful HTTP response with no
      // returned row can indicate that RLS prevented the delete or the ID
      // was already absent; don't report that as a confirmed deletion.
      const { data, error } = await supabase
        .from(table)
        .delete()
        .eq('id', id)
        .select('id');

      if (error) throw error;

      if (!Array.isArray(data) || data.length === 0) {
        console.warn(`Supabase delete did not remove a row from ${table} for id:`, id);
        setSyncStatus('error');
        // Refresh the UI from the cloud so it reflects the actual server state.
        forceCloudRefresh();
        return;
      }

      // Remove the deleted ID from the confirmed snapshot so a queued sync
      // cannot treat it as a new/changed local record.
      cloudSnapshotRef.current[keyName]?.delete(id);
      prevIdsRef.current[keyName] = (prevIdsRef.current[keyName] || []).filter((x) => x !== id);
      forceCloudRefresh();
    } catch (err) {
      console.warn(`Supabase delete failed (${table}):`, err);
      setSyncStatus('error');
      // Do not silently keep a potentially misleading local view.
      forceCloudRefresh();
    }
  };

  useEffect(() => {
    if (!supabase) return;
    let active = true;
    isHydratingRef.current = true;
    cloudReadyRef.current = {
      wages: false,
      cocoa: false,
      expenses: false,
      employees: false,
      contracts: false,
      settings: false,
    };

    const hydrateTable = (result, tableName, mapper, mapperToDb, setter, storageKey, readyKey) => {
      if (result.error) {
        console.warn(`Supabase read error (${tableName}):`, result.error.message);
        return false;
      }
      try {
        // Empty cloud results are authoritative and must clear stale local cache.
        const rows = (result.data || []).map(mapper);
        const snapshot = new Map();
        rows.forEach((row) => snapshot.set(row.id, JSON.stringify(mapperToDb(row))));
        cloudSnapshotRef.current[readyKey] = snapshot;
        setter(rows);
        try {
          localStorage.setItem(storageKey, JSON.stringify(rows));
        } catch (storageError) {
          console.warn(`Local cache update failed (${storageKey}):`, storageError);
        }
        prevIdsRef.current[readyKey] = (result.data || []).map((row) => row.id);
        cloudReadyRef.current[readyKey] = true;
        return true;
      } catch (mappingError) {
        console.warn(`Supabase data mapping error (${tableName}):`, mappingError);
        return false;
      }
    };

    (async () => {
      try {
        setSyncStatus('syncing');
        const [wRes, cRes, eRes, empRes, conRes, setRes] = await Promise.all([
          supabase.from('wages').select('*'),
          supabase.from('cocoa_sales').select('*'),
          supabase.from('expenses').select('*'),
          supabase.from('employees').select('*'),
          supabase.from('contracts').select('*'),
          supabase.from('app_settings').select('*'),
        ]);

        if (!active) return;

        const tableResults = [
          hydrateTable(wRes, 'wages', mapWageFromDb, mapWageToDb, setWages, 'nsr_wages', 'wages'),
          hydrateTable(cRes, 'cocoa_sales', mapCocoaFromDb, mapCocoaToDb, setCocoaSales, 'nsr_cocoa_sales', 'cocoa'),
          hydrateTable(eRes, 'expenses', mapExpenseFromDb, mapExpenseToDb, setExpenses, 'nsr_expenses', 'expenses'),
          hydrateTable(empRes, 'employees', mapEmployeeFromDb, mapEmployeeToDb, setEmployees, 'nsr_employees', 'employees'),
          hydrateTable(conRes, 'contracts', mapContractFromDb, mapContractToDb, setContracts, 'nsr_contracts', 'contracts'),
        ];

        if (setRes.error) {
          console.warn('Supabase read error (app_settings):', setRes.error.message);
        } else {
          cloudReadyRef.current.settings = true;
          (setRes.data || []).forEach((row) => {
            if (row.key === 'fields' && Array.isArray(row.value)) setFields(row.value);
            if (row.key === 'wageCategories' && Array.isArray(row.value)) setWageCategories(row.value);
            if (row.key === 'sellers' && Array.isArray(row.value)) setSellers(row.value);
            if (row.key === 'farmExpCats' && Array.isArray(row.value)) setFarmExpCats(row.value);
            if (row.key === 'homeExpCats' && Array.isArray(row.value)) setHomeExpCats(row.value);
          });
        }

        const allReadsSucceeded = tableResults.every(Boolean) && !setRes.error;
        setSyncStatus(allReadsSucceeded ? 'synced' : 'error');
      } catch (err) {
        console.warn('Supabase hydration failed; retaining local cache for tables that could not be read:', err);
        if (active) setSyncStatus('error');
      } finally {
        if (active) isHydratingRef.current = false;
      }
    })();

    return () => {
      active = false;
    };
  }, [cloudRefreshKey]);

  useEffect(() => {
    // Do not persist the first render's stale mobile cache over the cloud
    // snapshot while Supabase hydration is still in progress.
    if (supabase && isHydratingRef.current) return;
    try {
      localStorage.setItem('nsr_fields', JSON.stringify(fields));
      localStorage.setItem('nsr_wage_cats', JSON.stringify(wageCategories));
      localStorage.setItem('nsr_sellers', JSON.stringify(sellers));
      localStorage.setItem('nsr_farm_exp_cats', JSON.stringify(farmExpCats));
      localStorage.setItem('nsr_home_exp_cats', JSON.stringify(homeExpCats));
      localStorage.setItem('nsr_wages', JSON.stringify(wages));
      localStorage.setItem('nsr_cocoa_sales', JSON.stringify(cocoaSales));
      localStorage.setItem('nsr_expenses', JSON.stringify(expenses));
      localStorage.setItem('nsr_employees', JSON.stringify(employees));
      localStorage.setItem('nsr_contracts', JSON.stringify(contracts));
    } catch (e) {
      console.warn('Storage quota warning:', e);
    }
  }, [
    fields,
    wageCategories,
    sellers,
    farmExpCats,
    homeExpCats,
    wages,
    cocoaSales,
    expenses,
    employees,
    contracts,
  ]);

  useEffect(() => {
    if (!supabase || isHydratingRef.current) return;
    const timer = setTimeout(async () => {
      if (syncInFlightRef.current) {
        syncPendingRef.current = true;
        return;
      }

      syncInFlightRef.current = true;
      try {
        setSyncStatus('syncing');

        const syncTable = async (table, items, mapperToDb, keyName) => {
          if (!cloudReadyRef.current[keyName]) return;

          const baseline = cloudSnapshotRef.current[keyName];
          const current = new Map();
          const changedRows = [];

          for (const item of items) {
            const dbRow = mapperToDb(item);
            const serialized = JSON.stringify(dbRow);
            current.set(item.id, serialized);
            if (baseline.get(item.id) !== serialized) changedRows.push(dbRow);
          }

          const deletedIds = [...baseline.keys()].filter((id) => !current.has(id));
          if (deletedIds.length) {
            const { error } = await supabase.from(table).delete().in('id', deletedIds);
            if (error) throw error;
          }

          // Only explicitly added or edited rows are uploaded. A refresh with
          // unchanged cloud data therefore performs no record upserts.
          if (changedRows.length) {
            const { error } = await supabase
              .from(table)
              .upsert(changedRows, { onConflict: 'id' });
            if (error) throw error;
          }

          cloudSnapshotRef.current[keyName] = current;
          prevIdsRef.current[keyName] = [...current.keys()];
        };

        await syncTable('wages', wages, mapWageToDb, 'wages');
        await syncTable('cocoa_sales', cocoaSales, mapCocoaToDb, 'cocoa');
        await syncTable('expenses', expenses, mapExpenseToDb, 'expenses');
        await syncTable('employees', employees, mapEmployeeToDb, 'employees');
        await syncTable('contracts', contracts, mapContractToDb, 'contracts');

        if (cloudReadyRef.current.settings) {
          const settingsRows = [
            { key: 'fields', value: fields },
            { key: 'wageCategories', value: wageCategories },
            { key: 'sellers', value: sellers },
            { key: 'farmExpCats', value: farmExpCats },
            { key: 'homeExpCats', value: homeExpCats },
          ];
          const { error } = await supabase
            .from('app_settings')
            .upsert(settingsRows, { onConflict: 'key' });
          if (error) throw error;
        }

        const allCloudReadsReady = Object.values(cloudReadyRef.current).every(Boolean);
        setSyncStatus(allCloudReadsReady ? 'synced' : 'error');
      } catch (err) {
        console.warn('Supabase change synchronization failed:', err);
        setSyncStatus('error');
      } finally {
        syncInFlightRef.current = false;
        if (syncPendingRef.current) {
          syncPendingRef.current = false;
          setSyncCycle((value) => value + 1);
        }
      }
    }, 600);

    return () => clearTimeout(timer);
  }, [
    syncCycle,
    fields,
    wageCategories,
    sellers,
    farmExpCats,
    homeExpCats,
    wages,
    cocoaSales,
    expenses,
    employees,
    contracts,
  ]);

  const availableFYs = useMemo(() => {
    const fySet = new Set(['FY 2025-26', currentDefaultFY, 'FY 2027-28']);
    wages.forEach((w) => fySet.add(getFYFromDate(w.date)));
    cocoaSales.forEach((c) => fySet.add(getFYFromDate(c.date)));
    expenses.forEach((e) => fySet.add(getFYFromDate(e.date)));
    return Array.from(fySet).sort().reverse();
  }, [wages, cocoaSales, expenses, currentDefaultFY]);

  const handleAddField = (newField) => {
    const trimmed = newField.trim();
    if (!trimmed) return '';
    if (!fields.some((f) => f.toLowerCase() === trimmed.toLowerCase())) {
      setFields((prev) => [...prev, trimmed]);
    }
    return trimmed;
  };

  const fyWages = useMemo(
    () => wages.filter((w) => getFYFromDate(w.date) === selectedFY).sort((a, b) => b.date.localeCompare(a.date)),
    [wages, selectedFY]
  );

  const fyCocoa = useMemo(
    () =>
      cocoaSales
        .filter((c) => getFYFromDate(c.date) === selectedFY)
        .sort((a, b) => b.date.localeCompare(a.date)),
    [cocoaSales, selectedFY]
  );

  const fyExpenses = useMemo(
    () =>
      expenses
        .filter((e) => getFYFromDate(e.date) === selectedFY)
        .sort((a, b) => b.date.localeCompare(a.date)),
    [expenses, selectedFY]
  );

  const isStandaloneModule = activeTab === 'employees' || activeTab === 'contracts';

  return (
    <ErrorBoundary>
      <div className="min-h-screen bg-slate-100 flex justify-center">
        <div className="w-full max-w-md bg-slate-50 min-h-screen shadow-xl flex flex-col relative pb-20">
          {/* TOP STICKY HEADER */}
          <header className="sticky top-0 z-30 bg-emerald-900 text-white px-4 py-3 shadow-md">
            <div className="flex items-center justify-between gap-2">
              <div>
                <div className="flex items-center gap-1.5">
                  <span className="inline-block w-2.5 h-2.5 rounded-full bg-amber-400"></span>
                  <h1 className="text-base font-bold tracking-tight">NSR Farms</h1>
                  <span
                    title={
                      syncStatus === 'synced'
                        ? 'Synced with Supabase Cloud'
                        : syncStatus === 'syncing' || syncStatus === 'connecting'
                        ? 'Syncing with Supabase...'
                        : syncStatus === 'error'
                        ? 'Cloud Sync Error (Saved Offline)'
                        : 'Offline Local Mode'
                    }
                    className={`text-[9px] font-bold px-1.5 py-0.5 rounded-full border ${
                      syncStatus === 'synced'
                        ? 'bg-emerald-800 text-emerald-200 border-emerald-600'
                        : syncStatus === 'syncing' || syncStatus === 'connecting'
                        ? 'bg-amber-500/20 text-amber-200 border-amber-400/40'
                        : syncStatus === 'error'
                        ? 'bg-rose-500/20 text-rose-200 border-rose-400/40'
                        : 'bg-slate-800/70 text-slate-300 border-slate-600'
                    }`}
                  >
                    {syncStatus === 'synced'
                      ? 'Cloud ✓'
                      : syncStatus === 'syncing' || syncStatus === 'connecting'
                      ? 'Syncing...'
                      : syncStatus === 'error'
                      ? 'Retry Sync'
                      : 'Offline'}
                  </span>
                </div>
                <p className="text-[11px] text-emerald-200">
                  {isStandaloneModule
                    ? activeTab === 'employees'
                      ? 'Standalone • 1-Year Tenure Tracker'
                      : 'Multi-Year Orchard & Land Contracts'
                    : 'Financial Year: June – May'}
                </p>
              </div>

              {!isStandaloneModule ? (
                <div className="flex items-center gap-1.5 bg-emerald-800/90 border border-emerald-700 rounded-xl px-2.5 py-1.5">
                  <span className="text-[10px] uppercase tracking-wider text-emerald-300 font-semibold">
                    FY
                  </span>
                  <select
                    value={selectedFY}
                    onChange={(e) => setSelectedFY(e.target.value)}
                    className="bg-transparent text-xs font-bold text-white focus:outline-none cursor-pointer"
                  >
                    {availableFYs.map((fy) => (
                      <option key={fy} value={fy} className="text-slate-900 bg-white">
                        {fy}
                      </option>
                    ))}
                  </select>
                </div>
              ) : (
                <span className="text-[11px] font-semibold bg-amber-500/20 text-amber-200 border border-amber-400/30 px-2.5 py-1 rounded-full">
                  {activeTab === 'employees' ? 'No FY Limit' : 'Active Contracts'}
                </span>
              )}
            </div>
          </header>

          {/* MAIN SCROLLABLE VIEWPORT */}
          <main className="flex-1 p-3.5 space-y-4">
            {activeTab === 'dashboard' && (
              <DashboardView
                selectedFY={selectedFY}
                fyWages={fyWages}
                fyCocoa={fyCocoa}
                fyExpenses={fyExpenses}
                contracts={contracts}
                employees={employees}
                onToggleWageStatus={(id) =>
                  setWages((prev) =>
                    prev.map((w) =>
                      w.id === id ? { ...w, status: w.status === 'Paid' ? 'Pending' : 'Paid' } : w
                    )
                  )
                }
                onNavigate={setActiveTab}
              />
            )}

            {activeTab === 'wages' && (
              <DailyWagesView
                today={today}
                selectedFY={selectedFY}
                wages={fyWages}
                setWages={setWages}
                fields={fields}
                onAddField={handleAddField}
                categories={wageCategories}
                setCategories={setWageCategories}
                onOpenPdf={setPdfModal}
				onDeleteWage={(id) => deleteFromSupabase('wages', id, 'wages')}
              />
            )}

            {activeTab === 'cocoa' && (
              <CocoaSalesView
                today={today}
                selectedFY={selectedFY}
                sales={fyCocoa}
                setSales={setCocoaSales}
                sellers={sellers}
                setSellers={setSellers}
                onOpenLightbox={setLightboxImage}
                onOpenPdf={setPdfModal}
				onDeleteSale={(id) => deleteFromSupabase('cocoa_sales', id, 'cocoa')}
              />
            )}

            {activeTab === 'expenses' && (
              <ExpensesView
                today={today}
                selectedFY={selectedFY}
                expenses={fyExpenses}
                setExpenses={setExpenses}
                fields={fields}
                onAddField={handleAddField}
                farmCats={farmExpCats}
                setFarmCats={setFarmExpCats}
                homeCats={homeExpCats}
                setHomeCats={setHomeExpCats}
                onOpenLightbox={setLightboxImage}
                onOpenPdf={setPdfModal}
				onDeleteExpense={(id) => deleteFromSupabase('expenses', id, 'expenses')}
              />
            )}

            {activeTab === 'employees' && (
              <EmployeesView
                today={today}
                employees={employees}
                setEmployees={setEmployees}
                onTriggerMessage={setMessageModal}
                onOpenPdf={setPdfModal}
				onDeleteEmployee={(id) => deleteFromSupabase('employees', id, 'employees')}
              />
            )}

            {activeTab === 'contracts' && (
              <ContractsView
                today={today}
                contracts={contracts}
                setContracts={setContracts}
                fields={fields}
                onOpenLightbox={setLightboxImage}
                onTriggerMessage={setMessageModal}
                onOpenPdf={setPdfModal}
				onDeleteContract={(id) => deleteFromSupabase('contracts', id, 'contracts')}
              />
            )}

            {activeTab === 'more' && (
              <MoreView
                fields={fields}
                wageCategories={wageCategories}
                sellers={sellers}
                farmExpCats={farmExpCats}
                homeExpCats={homeExpCats}
                wages={wages}
                cocoaSales={cocoaSales}
                expenses={expenses}
                employees={employees}
                contracts={contracts}
                onForceCloudRefresh={forceCloudRefresh}
                onRestoreBackup={(data) => {
                  if (Array.isArray(data.fields)) setFields(data.fields);
                  if (Array.isArray(data.wageCategories)) setWageCategories(data.wageCategories);
                  if (Array.isArray(data.sellers)) setSellers(data.sellers);
                  if (Array.isArray(data.farmExpCats)) setFarmExpCats(data.farmExpCats);
                  if (Array.isArray(data.homeExpCats)) setHomeExpCats(data.homeExpCats);
                  if (Array.isArray(data.wages)) setWages(data.wages);
                  if (Array.isArray(data.cocoaSales)) setCocoaSales(data.cocoaSales);
                  if (Array.isArray(data.expenses)) setExpenses(data.expenses);
                  if (Array.isArray(data.employees)) setEmployees(data.employees);
                  if (Array.isArray(data.contracts)) setContracts(data.contracts);
                }}
                onResetDemo={() => {
                  setFields(DEFAULT_FIELDS);
                  setWageCategories(DEFAULT_WAGE_CATEGORIES);
                  setSellers(DEFAULT_SELLERS);
                  setFarmExpCats(DEFAULT_FARM_EXP_CATS);
                  setHomeExpCats(DEFAULT_HOME_EXP_CATS);
                  setWages(INITIAL_WAGES);
                  setCocoaSales(INITIAL_COCOA_SALES);
                  setExpenses(INITIAL_EXPENSES);
                  setEmployees(INITIAL_EMPLOYEES);
                  setContracts(INITIAL_CONTRACTS);
                }}
              />
            )}
          </main>

          {/* BOTTOM NAVIGATION BAR */}
          <nav className="fixed bottom-0 w-full max-w-md bg-white border-t border-slate-200 px-1 py-1.5 grid grid-cols-7 z-30 shadow-lg">
            {[
              { id: 'dashboard', label: 'Home', icon: 'M3 12l2-2m0 0l7-7 7 7M5 10v10a1 1 0 001 1h3m10-11l2 2m-2-2v10a1 1 0 01-1 1h-3m-6 0a1 1 0 001-1v-4a1 1 0 011-1h2a1 1 0 011 1v4a1 1 0 001 1m-6 0h6' },
              { id: 'wages', label: 'Wages', icon: 'M17 20h5v-2a3 3 0 00-5.356-1.857M17 20H7m10 0v-2c0-.656-.126-1.283-.356-1.857M7 20H2v-2a3 3 0 015.356-1.857M7 20v-2c0-.656.126-1.283.356-1.857m0 0a5.002 5.002 0 019.288 0M15 7a3 3 0 11-6 0 3 3 0 016 0z' },
              { id: 'cocoa', label: 'Cocoa', icon: 'M20 7l-8-4-8 4m16 0l-8 4m8-4v10l-8 4m0-10L4 7m8 4v10M4 7v10l8 4' },
              { id: 'expenses', label: 'Expense', icon: 'M9 14l6-6m-5.5.5h.01m4.99 5h.01M19 21V5a2 2 0 00-2-2H7a2 2 0 00-2 2v16l3.5-2 3.5 2 3.5-2 3.5 2z' },
              { id: 'employees', label: 'Staff', icon: 'M10 6H5a2 2 0 00-2 2v9a2 2 0 002 2h14a2 2 0 002-2V8a2 2 0 00-2-2h-5m-4 0V5a2 2 0 114 0v1m-4 0a2 2 0 104 0' },
              { id: 'contracts', label: 'Leases', icon: 'M9 12h6m-6 4h6m2 5H7a2 2 0 01-2-2V5a2 2 0 012-2h5.586a1 1 0 01.707.293l5.414 5.414a1 1 0 01.293.707V19a2 2 0 01-2 2z' },
              { id: 'more', label: 'More', icon: 'M4 6h16M4 12h16M4 18h16' },
            ].map((tab) => {
              const active = activeTab === tab.id;
              return (
                <button
                  key={tab.id}
                  onClick={() => setActiveTab(tab.id)}
                  className={`flex flex-col items-center justify-center py-1 rounded-lg transition-colors ${
                    active ? 'text-emerald-800 bg-emerald-50 font-bold' : 'text-slate-500 hover:text-slate-800'
                  }`}
                >
                  <svg className="w-4 h-4 mb-0.5" fill="none" stroke="currentColor" strokeWidth={active ? 2.3 : 1.8} viewBox="0 0 24 24">
                    <path strokeLinecap="round" strokeLinejoin="round" d={tab.icon} />
                  </svg>
                  <span className="text-[10px] leading-none">{tab.label}</span>
                </button>
              );
            })}
          </nav>

          {/* IMAGE LIGHTBOX MODAL */}
          {lightboxImage && (
            <div
              className="fixed inset-0 z-50 bg-black/85 flex items-center justify-center p-4"
              onClick={() => setLightboxImage(null)}
            >
              <div className="bg-white rounded-2xl p-3 max-w-sm w-full" onClick={(e) => e.stopPropagation()}>
                <div className="flex justify-between items-center mb-2">
                  <span className="text-xs font-bold text-slate-700">Attached Document / Receipt</span>
                  <button
                    onClick={() => setLightboxImage(null)}
                    className="px-2.5 py-1 bg-slate-100 rounded-lg text-xs font-bold text-slate-700"
                  >
                    Close
                  </button>
                </div>
                <img
                  src={lightboxImage}
                  alt="Receipt preview"
                  className="w-full max-h-[70vh] object-contain rounded-xl border border-slate-200 bg-slate-50"
                />
              </div>
            </div>
          )}

          {/* DIRECT PDF DOWNLOAD & PREVIEW MODAL */}
          {pdfModal && (
            <div className="fixed inset-0 z-50 bg-black/70 flex items-center justify-center p-3">
              <div className="bg-white rounded-2xl max-w-md w-full max-h-[88vh] flex flex-col shadow-2xl overflow-hidden">
                <div className="bg-emerald-900 text-white px-4 py-3 flex justify-between items-center gap-2">
                  <div className="min-w-0">
                    <h3 className="text-sm font-bold truncate">{pdfModal.title}</h3>
                    <p className="text-[11px] text-emerald-200 truncate">{pdfModal.subtitle}</p>
                  </div>
                  <div className="flex items-center gap-1.5 shrink-0">
                    <button
                      onClick={() => downloadPDFReportFile(pdfModal)}
                      className="px-3 py-1.5 bg-amber-400 text-slate-950 rounded-lg text-xs font-extrabold shadow"
                    >
                      Download .PDF
                    </button>
                    <button
                      onClick={() => setPdfModal(null)}
                      className="px-2.5 py-1.5 bg-emerald-800 rounded-lg text-xs font-semibold"
                    >
                      Close
                    </button>
                  </div>
                </div>
                <div className="p-4 overflow-y-auto space-y-3 text-xs">
                  {pdfModal.summary && (
                    <div className="bg-emerald-50 border border-emerald-200 rounded-xl p-2.5 font-semibold text-emerald-900">
                      {pdfModal.summary}
                    </div>
                  )}
                  <div className="overflow-x-auto border border-slate-200 rounded-xl">
                    <table className="w-full text-left border-collapse text-[11px]">
                      <thead>
                        <tr className="bg-slate-100 border-b border-slate-200">
                          {pdfModal.columns.map((c, idx) => (
                            <th key={idx} className="p-2 font-bold text-slate-700">
                              {c}
                            </th>
                          ))}
                        </tr>
                      </thead>
                      <tbody>
                        {pdfModal.rows.map((r, rIdx) => (
                          <tr key={rIdx} className="border-b border-slate-100">
                            {r.map((cell, cIdx) => (
                              <td key={cIdx} className="p-2 text-slate-700">
                                {cell}
                              </td>
                            ))}
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              </div>
            </div>
          )}

          {/* WHATSAPP / SMS NOTIFICATION DISPATCH MODAL */}
          {messageModal && (
            <div className="fixed inset-0 z-50 bg-black/70 flex items-center justify-center p-4">
              <div className="bg-white rounded-2xl max-w-sm w-full p-4 shadow-2xl space-y-3 border border-emerald-200">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-bold uppercase tracking-wider text-emerald-700">
                    Automated Message Dispatch
                  </span>
                  <button
                    onClick={() => setMessageModal(null)}
                    className="text-xs font-bold text-slate-500 px-2 py-1"
                  >
                    ✕
                  </button>
                </div>
                <div>
                  <h4 className="text-sm font-bold text-slate-900">{messageModal.title}</h4>
                  <p className="text-xs text-slate-500">
                    To: <span className="font-semibold text-slate-800">{messageModal.recipientName}</span> (
                    {messageModal.phone})
                  </p>
                </div>
                <div className="bg-emerald-50/80 border border-emerald-200 rounded-xl p-3 text-xs text-slate-800 whitespace-pre-line font-medium">
                  {messageModal.body}
                </div>
                <div className="grid grid-cols-2 gap-2 pt-1">
                  <a
                    href={`https://wa.me/91${String(messageModal.phone).replace(/\D/g, '')}?text=${encodeURIComponent(
                      messageModal.body
                    )}`}
                    target="_blank"
                    rel="noreferrer"
                    onClick={() => setMessageModal(null)}
                    className="py-2.5 bg-emerald-600 text-white rounded-xl text-xs font-bold text-center shadow"
                  >
                    Send WhatsApp
                  </a>
                  <a
                    href={`sms:${String(messageModal.phone).replace(/\D/g, '')}?body=${encodeURIComponent(
                      messageModal.body
                    )}`}
                    onClick={() => setMessageModal(null)}
                    className="py-2.5 bg-slate-800 text-white rounded-xl text-xs font-bold text-center shadow"
                  >
                    Send SMS
                  </a>
                </div>
              </div>
            </div>
          )}
        </div>
      </div>
    </ErrorBoundary>
  );
}

// ============================================================================
// 1. DASHBOARD VIEW
// ============================================================================
function DashboardView({
  selectedFY,
  fyWages,
  fyCocoa,
  fyExpenses,
  contracts,
  employees,
  onToggleWageStatus,
  onNavigate,
}) {
  const totalCocoaRevenue = fyCocoa.reduce((sum, c) => sum + c.qtyKg * c.ratePerKg, 0);
  const totalCocoaKgs = fyCocoa.reduce((sum, c) => sum + Number(c.qtyKg || 0), 0);

  const wageStats = fyWages.reduce(
    (acc, w) => {
      const men = Number(w.menCount || 0);
      const women = Number(w.womenCount || 0);
      const total = men * Number(w.menRate || 0) + women * Number(w.womenRate || 0);

      acc.total += total;
      acc.men += men;
      acc.women += women;

      if (w.status === 'Pending') {
        acc.pending += total;
        acc.pendingCount += 1;
        acc.pendingMen += men;
        acc.pendingWomen += women;
      } else {
        acc.paid += total;
      }
      return acc;
    },
    { total: 0, paid: 0, pending: 0, pendingCount: 0, men: 0, women: 0, pendingMen: 0, pendingWomen: 0 }
  );

  const farmExpTotal = fyExpenses
    .filter((e) => e.folder === 'farm')
    .reduce((sum, e) => sum + Number(e.amount || 0), 0);
  const homeExpTotal = fyExpenses
    .filter((e) => e.folder === 'home')
    .reduce((sum, e) => sum + Number(e.amount || 0), 0);
  const totalExpenses = farmExpTotal + homeExpTotal;

  const netFarmCashflow = totalCocoaRevenue - (wageStats.total + farmExpTotal);
  const pendingWagesList = fyWages.filter((w) => w.status === 'Pending');

  const leaseSummary = contracts.reduce(
    (acc, c) => {
      c.installments.forEach((inst) => {
        acc.total += Number(inst.amount || 0);
        if (inst.status === 'Paid') acc.received += Number(inst.amount || 0);
        else acc.pending += Number(inst.amount || 0);
      });
      return acc;
    },
    { total: 0, received: 0, pending: 0 }
  );

  return (
    <div className="space-y-3.5">
      <div className="grid grid-cols-2 gap-2.5">
        <div
          onClick={() => onNavigate('cocoa')}
          className="bg-gradient-to-br from-emerald-800 to-emerald-950 text-white p-3.5 rounded-2xl shadow cursor-pointer"
        >
          <p className="text-[11px] text-emerald-200 font-medium">Cocoa Sales ({selectedFY})</p>
          <p className="text-lg font-extrabold mt-0.5">{formatCurrency(totalCocoaRevenue)}</p>
          <p className="text-[11px] text-emerald-300 mt-1">{totalCocoaKgs.toLocaleString('en-IN')} Kgs Sold</p>
        </div>

        <div
          onClick={() => onNavigate('wages')}
          className="bg-white border border-amber-200 p-3.5 rounded-2xl shadow-sm cursor-pointer"
        >
          <p className="text-[11px] text-slate-500 font-medium">Pending Wage Payouts</p>
          <p className="text-lg font-extrabold text-amber-700 mt-0.5">
            {formatCurrency(wageStats.pending)}
          </p>
          <p className="text-[11px] text-slate-500 mt-1">
            {wageStats.pendingCount} unpaid day{wageStats.pendingCount === 1 ? '' : 's'} • Total{' '}
            {formatCurrency(wageStats.total)}
          </p>
		  <p className="text-[11px] text-slate-600 mt-0.5">
		  FY Men: <span className="font-semibold text-slate-800">{Number(wageStats.men || 0).toLocaleString('en-IN')}</span> · Women:{' '}
		  <span className="font-semibold text-slate-800">{Number(wageStats.women || 0).toLocaleString('en-IN')}</span>
		  </p>
        </div>
      </div>

      <div
        onClick={() => onNavigate('expenses')}
        className="bg-white rounded-2xl p-3.5 border border-slate-200 shadow-sm cursor-pointer"
      >
        <div className="flex justify-between items-center mb-2">
          <h2 className="text-xs font-bold uppercase tracking-wider text-slate-500">
            Expenses Summary ({selectedFY})
          </h2>
          <span className="text-sm font-extrabold text-rose-700">{formatCurrency(totalExpenses)}</span>
        </div>
        <div className="grid grid-cols-2 gap-2">
          <div className="bg-emerald-50/70 border border-emerald-100 rounded-xl p-2.5">
            <span className="text-[11px] text-emerald-800 font-semibold block">Farm Expenses</span>
            <span className="text-sm font-bold text-slate-900">{formatCurrency(farmExpTotal)}</span>
          </div>
          <div className="bg-indigo-50/70 border border-indigo-100 rounded-xl p-2.5">
            <span className="text-[11px] text-indigo-800 font-semibold block">Home Expenses</span>
            <span className="text-sm font-bold text-slate-900">{formatCurrency(homeExpTotal)}</span>
          </div>
        </div>
      </div>

      <div className="grid grid-cols-2 gap-2.5">
        <div className="bg-white rounded-2xl p-3 border border-slate-200 shadow-sm">
          <p className="text-[11px] text-slate-500 font-medium">Net Farm Cashflow</p>
          <p
            className={`text-base font-extrabold mt-0.5 ${
              netFarmCashflow >= 0 ? 'text-emerald-700' : 'text-rose-700'
            }`}
          >
            {formatCurrency(netFarmCashflow)}
          </p>
          <p className="text-[10px] text-slate-400 mt-0.5">Cocoa − (Wages + Farm Exp)</p>
        </div>

        <div
          onClick={() => onNavigate('contracts')}
          className="bg-white rounded-2xl p-3 border border-slate-200 shadow-sm cursor-pointer"
        >
          <p className="text-[11px] text-slate-500 font-medium">Lease Receivables</p>
          <p className="text-base font-extrabold text-teal-800 mt-0.5">
            {formatCurrency(leaseSummary.received)}
          </p>
          <p className="text-[10px] text-amber-700 font-semibold mt-0.5">
            Pending: {formatCurrency(leaseSummary.pending)}
          </p>
        </div>
      </div>

      <div className="bg-white rounded-2xl p-3.5 border border-slate-200 shadow-sm">
        <div className="flex items-center justify-between mb-2.5">
          <h3 className="text-xs font-bold uppercase tracking-wider text-slate-600">
            Pending Daily Wage Payouts
          </h3>
          <span className="text-[11px] font-bold px-2 py-0.5 rounded-full bg-amber-100 text-amber-800">
            {pendingWagesList.length}
          </span>
        </div>

        {pendingWagesList.length === 0 ? (
          <p className="text-xs text-slate-500 py-2 text-center">
            All daily wage entries for {selectedFY} are settled!
          </p>
        ) : (
          <div className="space-y-2">
            {pendingWagesList.map((w) => {
              const total = w.menCount * w.menRate + w.womenCount * w.womenRate;
              return (
                <div
                  key={w.id}
                  className="flex items-center justify-between p-2.5 rounded-xl bg-amber-50/60 border border-amber-200"
                >
                  <div>
                    <div className="flex items-center gap-1.5">
                      <span className="text-xs font-bold text-slate-800">
                        {formatDateDisplay(w.date)}
                      </span>
                      <span className="text-[10px] px-1.5 py-0.5 rounded bg-white border border-amber-200 text-amber-800 font-semibold">
                        {w.menCount}M / {w.womenCount}W
                      </span>
                    </div>
                    <p className="text-[11px] text-slate-600 mt-0.5">
                      {[
                        w.menCount > 0 ? `${w.menField} (${w.menCategory})` : '',
                        w.womenCount > 0 ? `${w.womenField} (${w.womenCategory})` : '',
                      ]
                        .filter(Boolean)
                        .join(' • ')}
                    </p>
                  </div>
                  <div className="text-right">
                    <p className="text-xs font-extrabold text-slate-900">{formatCurrency(total)}</p>
                    <button
                      onClick={() => onToggleWageStatus(w.id)}
                      className="mt-1 text-[10px] font-bold px-2.5 py-1 rounded-lg bg-emerald-700 text-white"
                    >
                      Mark Paid
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>

      <div className="bg-slate-800 text-white rounded-2xl p-3.5 flex items-center justify-between">
        <div>
          <p className="text-xs font-bold">
            {employees.length} Permanent Staff • {contracts.length} Orchard Lease
          </p>
          <p className="text-[11px] text-slate-300">Tap to manage tenure logs or installments</p>
        </div>
        <button
          onClick={() => onNavigate('contracts')}
          className="px-3 py-1.5 bg-amber-500 text-slate-950 rounded-xl text-xs font-bold"
        >
          View Leases
        </button>
      </div>
    </div>
  );
}

// ============================================================================
// 2. DAILY WAGE WORKERS MODULE
// ============================================================================
function DailyWagesView({
  today,
  selectedFY,
  wages,
  setWages,
  onDeleteWage,
  fields,
  onAddField,
  categories,
  setCategories,
  onOpenPdf,
}) {
  const [editingId, setEditingId] = useState(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState(null);
  const [date, setDate] = useState(today);
  const [status, setStatus] = useState('Pending');

  const [menField, setMenField] = useState('');
  const [menCount, setMenCount] = useState('0');
  const [menDesc, setMenDesc] = useState('');
  const [menCategory, setMenCategory] = useState(categories[0] || 'Harvesting');
  const [menRate, setMenRate] = useState('600');

  const [womenField, setWomenField] = useState('');
  const [womenCount, setWomenCount] = useState('0');
  const [womenDesc, setWomenDesc] = useState('');
  const [womenCategory, setWomenCategory] = useState(categories[1] || categories[0] || 'Pod Breaking');
  const [womenRate, setWomenRate] = useState('400');

  const [addingFieldTarget, setAddingFieldTarget] = useState(null);
  
  const [newFieldText, setNewFieldText] = useState('');
  const [addingCatTarget, setAddingCatTarget] = useState(null);
  const [newCatText, setNewCatText] = useState('');
  const [errorMsg, setErrorMsg] = useState('');

  const [filterCategory, setFilterCategory] = useState('ALL');
  const [filterField, setFilterField] = useState('ALL');
  const [filterStatus, setFilterStatus] = useState('ALL');

  const menTotal = parseIndianNumber(menCount) * parseIndianNumber(menRate);
  const womenTotal = parseIndianNumber(womenCount) * parseIndianNumber(womenRate);
  const grandTotal = menTotal + womenTotal;

  const resetForm = () => {
    setEditingId(null);
    setDate(today);
    setStatus('Pending');
    setMenField('');
    setMenCount('0');
    setMenDesc('');
    setMenCategory(categories[0] || 'Harvesting');
    setMenRate('600');
    setWomenField('');
    setWomenCount('0');
    setWomenDesc('');
    setWomenCategory(categories[1] || categories[0] || 'Pod Breaking');
    setWomenRate('400');
    setErrorMsg('');
  };

  const handleSaveNewField = (target) => {
    const created = onAddField(newFieldText);
    if (created) {
      if (target === 'men') setMenField(created);
      if (target === 'women') setWomenField(created);
    }
    setNewFieldText('');
    setAddingFieldTarget(null);
  };

  const handleSaveNewCategory = (target) => {
    const trimmed = newCatText.trim();
    if (trimmed) {
      if (!categories.some((c) => c.toLowerCase() === trimmed.toLowerCase())) {
        setCategories((prev) => [...prev, trimmed]);
      }
      if (target === 'men') setMenCategory(trimmed);
      if (target === 'women') setWomenCategory(trimmed);
    }
    setNewCatText('');
    setAddingCatTarget(null);
  };

  const handleSubmit = (e) => {
    e.preventDefault();
    setErrorMsg('');

    if (!date || date > today) {
      setErrorMsg('Please choose today or a valid back-dated date (no future dates allowed).');
      return;
    }

    const mCnt = parseIndianNumber(menCount);
    const wCnt = parseIndianNumber(womenCount);
    if (mCnt <= 0 && wCnt <= 0) {
      setErrorMsg('Enter at least 1 Male or Female worker count.');
      return;
    }

    if (mCnt > 0 && !menField) {
      setErrorMsg('Field (Men) is mandatory when Men Count is greater than 0.');
      return;
    }

    if (wCnt > 0 && !womenField) {
      setErrorMsg('Field (Women) is mandatory when Women Count is greater than 0.');
      return;
    }

    const payload = {
      id: editingId || `w-${Date.now()}`,
      date,
      menField: mCnt > 0 ? menField : '',
      menCount: mCnt,
      menDesc: mCnt > 0 ? menDesc.trim() : '',
      menCategory,
      menRate: parseIndianNumber(menRate),
      womenField: wCnt > 0 ? womenField : '',
      womenCount: wCnt,
      womenDesc: wCnt > 0 ? womenDesc.trim() : '',
      womenCategory,
      womenRate: parseIndianNumber(womenRate),
      status,
    };

    if (editingId) {
      setWages((prev) => prev.map((item) => (item.id === editingId ? payload : item)));
    } else {
      setWages((prev) => [payload, ...prev]);
    }
    resetForm();
  };

  const handleEdit = (item) => {
    setEditingId(item.id);
    setDate(item.date);
    setStatus(item.status);
    setMenField(item.menField || '');
    setMenCount(formatIndianInput(item.menCount));
    setMenDesc(item.menDesc);
    setMenCategory(item.menCategory);
    setMenRate(formatIndianInput(item.menRate));
    setWomenField(item.womenField || '');
    setWomenCount(formatIndianInput(item.womenCount));
    setWomenDesc(item.womenDesc);
    setWomenCategory(item.womenCategory);
    setWomenRate(formatIndianInput(item.womenRate));
    setErrorMsg('');
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const filteredLogs = useMemo(() => {
    return wages.filter((w) => {
      const catMatch =
        filterCategory === 'ALL' ||
        (w.menCount > 0 && w.menCategory === filterCategory) ||
        (w.womenCount > 0 && w.womenCategory === filterCategory);
      const fieldMatch =
        filterField === 'ALL' ||
        (w.menCount > 0 && w.menField === filterField) ||
        (w.womenCount > 0 && w.womenField === filterField);
      const statusMatch = filterStatus === 'ALL' || w.status === filterStatus;
      return catMatch && fieldMatch && statusMatch;
    });
  }, [wages, filterCategory, filterField, filterStatus]);

  const wageBannerStats = filteredLogs.reduce(
    (acc, w) => {
      const men = Number(w?.menCount || 0);
      const women = Number(w?.womenCount || 0);
      const amount =
        men * Number(w?.menRate || 0) + women * Number(w?.womenRate || 0);

      acc.men += men;
      acc.women += women;
      acc.totalAmount += amount;
      return acc;
    },
    { men: 0, women: 0, totalAmount: 0 }
  );
  const handleExportCSV = () => {
    const headers = [
      'Date',
      'FY',
      'Men Field',
      'Men Count',
      'Men Category',
      'Men Work',
      'Men Rate',
      'Men Total',
      'Women Field',
      'Women Count',
      'Women Category',
      'Women Work',
      'Women Rate',
      'Women Total',
      'Combined Total',
      'Status',
    ];
    const rows = filteredLogs.map((w) => {
      const mTot = w.menCount * w.menRate;
      const wTot = w.womenCount * w.womenRate;
      return [
        w.date,
        getFYFromDate(w.date),
        w.menField || '-',
        w.menCount,
        w.menCount > 0 ? w.menCategory : '-',
        w.menDesc || '-',
        w.menRate,
        mTot,
        w.womenField || '-',
        w.womenCount,
        w.womenCount > 0 ? w.womenCategory : '-',
        w.womenDesc || '-',
        w.womenRate,
        wTot,
        mTot + wTot,
        w.status,
      ];
    });
    downloadCSV(`NSR_Farms_Daily_Wages_${selectedFY}_${filterCategory}.csv`, headers, rows);
  };

  const handleExportPDF = () => {
    const wageSummary = filteredLogs.reduce(
	(acc, w) => {
		const men = Number(w?.menCount || 0);
		const women = Number(w?.womenCount || 0);
		const total = men * Number(w?.menRate || 0) + women * Number(w?.womenRate || 0);
		acc.men += men;
		acc.women += women;
		acc.total += total;
		return acc;
		},
		{ men: 0, women: 0, total: 0 }
		);
    const payload = {
      filename: `NSR_Farms_Daily_Wages_${selectedFY}_${filterCategory}.pdf`,
      title: `Daily Wage Workers Report (${selectedFY})`,
      subtitle: `Category: ${filterCategory} | Field: ${filterField} | Status: ${filterStatus}`,
      summary: `Total Entries: ${filteredLogs.length} | Men: ${wageSummary.men.toLocaleString('en-IN')} | Women: ${wageSummary.women.toLocaleString('en-IN')} | Total Wage Amount: ${formatPdfCurrency(wageSummary.total)}`,
      columns: ['Date', 'Men (Field / Cat / Amt)', 'Women (Field / Cat / Amt)', 'Total', 'Status'],
      rows: filteredLogs.map((w) => {
        const mTot = w.menCount * w.menRate;
        const wTot = w.womenCount * w.womenRate;
        return [
          formatDateDisplay(w.date),
          w.menCount > 0
            ? `${w.menCount}M | ${w.menField} (${w.menCategory}) = ${formatPdfCurrency(mTot)}`
            : '0M',
          w.womenCount > 0
            ? `${w.womenCount}W | ${w.womenField} (${w.womenCategory}) = ${formatPdfCurrency(wTot)}`
            : '0W',
          formatPdfCurrency(mTot + wTot),
          w.status,
        ];
      }),
    };
    downloadPDFReportFile(payload);
    onOpenPdf(payload);
  };

  return (
    <div className="space-y-4">
	{/* FY Summary Banner */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 rounded-xl border border-emerald-200 bg-emerald-50/60 p-3.5">
        <div className="rounded-lg bg-white border border-emerald-100 px-3.5 py-2.5">
          <div className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">
            Men ({selectedFY})
          </div>
          <div className="text-lg font-bold text-slate-900 mt-0.5">
            {Number(wageBannerStats?.men || 0).toLocaleString('en-IN')}
          </div>
        </div>

        <div className="rounded-lg bg-white border border-emerald-100 px-3.5 py-2.5">
          <div className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">
            Women ({selectedFY})
          </div>
          <div className="text-lg font-bold text-slate-900 mt-0.5">
            {Number(wageBannerStats?.women || 0).toLocaleString('en-IN')}
          </div>
        </div>

        <div className="rounded-lg bg-white border border-emerald-100 px-3.5 py-2.5">
          <div className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">
            Total Amount ({selectedFY})
          </div>
          <div className="text-lg font-bold text-emerald-800 mt-0.5">
            {formatCurrency(wageBannerStats?.totalAmount || 0)}
          </div>
        </div>
      </div>
      <form
        onSubmit={handleSubmit}
        className="bg-white rounded-2xl p-3.5 border border-slate-200 shadow-sm space-y-3.5"
      >

        <div className="flex items-center justify-between">
          <h2 className="text-sm font-bold text-slate-900">
            {editingId ? 'Edit Daily Wage Entry' : 'New Daily Wage Entry'}
          </h2>
          {editingId && (
            <button
              type="button"
              onClick={resetForm}
              className="text-xs font-semibold text-rose-600 underline"
            >
              Cancel Edit
            </button>
          )}
        </div>

        {errorMsg && (
          <div className="p-2.5 rounded-xl bg-rose-50 border border-rose-200 text-xs font-semibold text-rose-700">
            {errorMsg}
          </div>
        )}

        <div className="grid grid-cols-2 gap-2.5">
          <div>
            <label className="block text-[11px] font-bold text-slate-600 mb-1">
              Work Date (No Future) *
            </label>
            <div className="relative flex items-center">
                  <input
                    type="text"
                    inputMode="numeric"
                    placeholder="dd-mm-yyyy"
                    maxLength={10}
                    value={
                      /^\d{4}-\d{2}-\d{2}$/.test(date || "")
                        ? `${date.slice(8, 10)}-${date.slice(5, 7)}-${date.slice(0, 4)}`
                        : date || ""
                    }
                    onChange={(e) => {
                      const digits = e.target.value.replace(/\D/g, "").slice(0, 8);
                      let masked = digits;
                      if (digits.length > 4) {
                        masked = `${digits.slice(0, 2)}-${digits.slice(2, 4)}-${digits.slice(4)}`;
                      } else if (digits.length > 2) {
                        masked = `${digits.slice(0, 2)}-${digits.slice(2)}`;
                      }
                      const m = /^(\d{2})-(\d{2})-(\d{4})$/.exec(masked);
                      if (m) {
                        const iso = `${m[3]}-${m[2]}-${m[1]}`;
                        if (!today || iso <= today) setDate(iso);
                      } else {
                        setDate(masked);
                      }
                    }}
                    onBlur={(e) => {
                      const m = /^(\d{2})-(\d{2})-(\d{4})$/.exec(e.target.value.trim());
                      if (m) {
                        const iso = `${m[3]}-${m[2]}-${m[1]}`;
                        if (!today || iso <= today) setDate(iso);
                      }
                    }}
                    required
                    className="w-full pr-8 px-2.5 py-2 rounded-xl border border-slate-300 text-xs font-semibold"
                  />
                  <input
                    type="date"
                    max={today}
                    value={/^\d{4}-\d{2}-\d{2}$/.test(date || "") ? date : ""}
                    onChange={(e) => setDate(e.target.value)}
                    aria-label="Pick Work Date"
                    className="absolute right-2 w-5 h-5 opacity-0 cursor-pointer"
                  />
                  <span className="pointer-events-none absolute right-2.5 text-xs text-slate-500">📅</span>
                </div>
          </div>
          <div>
            <label className="block text-[11px] font-bold text-slate-600 mb-1">Payment Status</label>
            <select
              value={status}
              onChange={(e) => setStatus(e.target.value)}
              className="w-full px-2.5 py-2 rounded-xl border border-slate-300 text-xs font-semibold bg-white"
            >
              <option value="Pending">Pending</option>
              <option value="Paid">Paid</option>
            </select>
          </div>
        </div>

        {/* MEN SECTION */}
        <div className="rounded-2xl bg-sky-50/70 border border-sky-200 p-3 space-y-2.5">
          <div className="flex items-center justify-between">
            <span className="text-xs font-extrabold text-sky-900 uppercase tracking-wide">
              Men Workers Section
            </span>
            <span className="text-xs font-extrabold text-sky-800 bg-white px-2.5 py-0.5 rounded-full border border-sky-200">
              Men Pay: {formatCurrency(menTotal)}
            </span>
          </div>

          <div>
            <div className="flex items-center justify-between mb-1">
              <label className="text-[11px] font-bold text-slate-700">
                Field (Men) <span className="text-rose-600">*</span>
              </label>
              <button
                type="button"
                onClick={() => {
                  setAddingFieldTarget(addingFieldTarget === 'men' ? null : 'men');
                  setNewFieldText('');
                }}
                className="text-[11px] font-bold text-sky-700"
              >
                + New Field
              </button>
            </div>
            {addingFieldTarget === 'men' ? (
              <div className="flex gap-1.5">
                <input
                  type="text"
                  placeholder="Enter new field name..."
                  value={newFieldText}
                  onChange={(e) => setNewFieldText(e.target.value)}
                  className="flex-1 px-2.5 py-1.5 rounded-xl border border-sky-300 text-xs bg-white"
                />
                <button
                  type="button"
                  onClick={() => handleSaveNewField('men')}
                  className="px-3 py-1.5 bg-sky-700 text-white rounded-xl text-xs font-bold"
                >
                  Add
                </button>
              </div>
            ) : (
              <select
                value={menField}
                onChange={(e) => setMenField(e.target.value)}
                className={`w-full px-2.5 py-2 rounded-xl border text-xs font-semibold bg-white ${
                  parseIndianNumber(menCount) > 0 && !menField ? 'border-rose-400 bg-rose-50/30' : 'border-sky-200'
                }`}
              >
                <option value="">-- Select Field for Men (Required) * --</option>
                {fields.map((f) => (
                  <option key={f} value={f}>
                    {f}
                  </option>
                ))}
              </select>
            )}
          </div>

          <div className="grid grid-cols-2 gap-2">
            <div>
              <label className="block text-[11px] font-bold text-slate-600 mb-1">No. of Men</label>
              <input
                type="text"
                inputMode="numeric"
                value={menCount}
                onChange={(e) => setMenCount(formatIndianInput(e.target.value))}
                className="w-full px-2.5 py-2 rounded-xl border border-sky-200 text-xs font-bold bg-white"
              />
            </div>
            <div>
              <label className="block text-[11px] font-bold text-slate-600 mb-1">
                Wage / Man (₹)
              </label>
              <input
                type="text"
                inputMode="numeric"
                value={menRate}
                onChange={(e) => setMenRate(formatIndianInput(e.target.value))}
                className="w-full px-2.5 py-2 rounded-xl border border-sky-200 text-xs font-bold bg-white"
              />
            </div>
          </div>

          <div>
            <div className="flex items-center justify-between mb-1">
              <label className="text-[11px] font-bold text-slate-600">Work Category (Men)</label>
              <button
                type="button"
                onClick={() => {
                  setAddingCatTarget(addingCatTarget === 'men' ? null : 'men');
                  setNewCatText('');
                }}
                className="text-[11px] font-bold text-sky-700"
              >
                + New Category
              </button>
            </div>
            {addingCatTarget === 'men' ? (
              <div className="flex gap-1.5">
                <input
                  type="text"
                  placeholder="New category..."
                  value={newCatText}
                  onChange={(e) => setNewCatText(e.target.value)}
                  className="flex-1 px-2.5 py-1.5 rounded-xl border border-sky-300 text-xs bg-white"
                />
                <button
                  type="button"
                  onClick={() => handleSaveNewCategory('men')}
                  className="px-3 py-1.5 bg-sky-700 text-white rounded-xl text-xs font-bold"
                >
                  Save
                </button>
              </div>
            ) : (
              <select
                value={menCategory}
                onChange={(e) => setMenCategory(e.target.value)}
                className="w-full px-2.5 py-2 rounded-xl border border-sky-200 text-xs font-semibold bg-white"
              >
                {categories.map((c) => (
                  <option key={c} value={c}>
                    {c}
                  </option>
                ))}
              </select>
            )}
          </div>

          <div>
            <label className="block text-[11px] font-bold text-slate-600 mb-1">
              Work Description (Men)
            </label>
            <input
              type="text"
              placeholder="e.g. Harvesting ripe cocoa pods in Block A"
              value={menDesc}
              onChange={(e) => setMenDesc(e.target.value)}
              className="w-full px-2.5 py-2 rounded-xl border border-sky-200 text-xs bg-white"
            />
          </div>
        </div>

        {/* WOMEN SECTION */}
        <div className="rounded-2xl bg-purple-50/70 border border-purple-200 p-3 space-y-2.5">
          <div className="flex items-center justify-between">
            <span className="text-xs font-extrabold text-purple-900 uppercase tracking-wide">
              Women Workers Section
            </span>
            <span className="text-xs font-extrabold text-purple-800 bg-white px-2.5 py-0.5 rounded-full border border-purple-200">
              Women Pay: {formatCurrency(womenTotal)}
            </span>
          </div>

          <div>
            <div className="flex items-center justify-between mb-1">
              <label className="text-[11px] font-bold text-slate-700">
                Field (Women) <span className="text-rose-600">*</span>
              </label>
              <button
                type="button"
                onClick={() => {
                  setAddingFieldTarget(addingFieldTarget === 'women' ? null : 'women');
                  setNewFieldText('');
                }}
                className="text-[11px] font-bold text-purple-700"
              >
                + New Field
              </button>
            </div>
            {addingFieldTarget === 'women' ? (
              <div className="flex gap-1.5">
                <input
                  type="text"
                  placeholder="Enter new field name..."
                  value={newFieldText}
                  onChange={(e) => setNewFieldText(e.target.value)}
                  className="flex-1 px-2.5 py-1.5 rounded-xl border border-purple-300 text-xs bg-white"
                />
                <button
                  type="button"
                  onClick={() => handleSaveNewField('women')}
                  className="px-3 py-1.5 bg-purple-700 text-white rounded-xl text-xs font-bold"
                >
                  Add
                </button>
              </div>
            ) : (
              <select
                value={womenField}
                onChange={(e) => setWomenField(e.target.value)}
                className={`w-full px-2.5 py-2 rounded-xl border text-xs font-semibold bg-white ${
                  parseIndianNumber(womenCount) > 0 && !womenField
                    ? 'border-rose-400 bg-rose-50/30'
                    : 'border-purple-200'
                }`}
              >
                <option value="">-- Select Field for Women (Required) * --</option>
                {fields.map((f) => (
                  <option key={f} value={f}>
                    {f}
                  </option>
                ))}
              </select>
            )}
          </div>

          <div className="grid grid-cols-2 gap-2">
            <div>
              <label className="block text-[11px] font-bold text-slate-600 mb-1">No. of Women</label>
              <input
                type="text"
                inputMode="numeric"
                value={womenCount}
                onChange={(e) => setWomenCount(formatIndianInput(e.target.value))}
                className="w-full px-2.5 py-2 rounded-xl border border-purple-200 text-xs font-bold bg-white"
              />
            </div>
            <div>
              <label className="block text-[11px] font-bold text-slate-600 mb-1">
                Wage / Woman (₹)
              </label>
              <input
                type="text"
                inputMode="numeric"
                value={womenRate}
                onChange={(e) => setWomenRate(formatIndianInput(e.target.value))}
                className="w-full px-2.5 py-2 rounded-xl border border-purple-200 text-xs font-bold bg-white"
              />
            </div>
          </div>

          <div>
            <div className="flex items-center justify-between mb-1">
              <label className="text-[11px] font-bold text-slate-600">Work Category (Women)</label>
              <button
                type="button"
                onClick={() => {
                  setAddingCatTarget(addingCatTarget === 'women' ? null : 'women');
                  setNewCatText('');
                }}
                className="text-[11px] font-bold text-purple-700"
              >
                + New Category
              </button>
            </div>
            {addingCatTarget === 'women' ? (
              <div className="flex gap-1.5">
                <input
                  type="text"
                  placeholder="New category..."
                  value={newCatText}
                  onChange={(e) => setNewCatText(e.target.value)}
                  className="flex-1 px-2.5 py-1.5 rounded-xl border border-purple-300 text-xs bg-white"
                />
                <button
                  type="button"
                  onClick={() => handleSaveNewCategory('women')}
                  className="px-3 py-1.5 bg-purple-700 text-white rounded-xl text-xs font-bold"
                >
                  Save
                </button>
              </div>
            ) : (
              <select
                value={womenCategory}
                onChange={(e) => setWomenCategory(e.target.value)}
                className="w-full px-2.5 py-2 rounded-xl border border-purple-200 text-xs font-semibold bg-white"
              >
                {categories.map((c) => (
                  <option key={c} value={c}>
                    {c}
                  </option>
                ))}
              </select>
            )}
          </div>

          <div>
            <label className="block text-[11px] font-bold text-slate-600 mb-1">
              Work Description (Women)
            </label>
            <input
              type="text"
              placeholder="e.g. Pod breaking & wet bean extraction"
              value={womenDesc}
              onChange={(e) => setWomenDesc(e.target.value)}
              className="w-full px-2.5 py-2 rounded-xl border border-purple-200 text-xs bg-white"
            />
          </div>
        </div>

        <div className="bg-emerald-900 text-white rounded-2xl p-3 flex items-center justify-between shadow">
          <div>
            <p className="text-[11px] text-emerald-200 font-medium">Combined Salary for the Day</p>
            <p className="text-[10px] text-emerald-300">
              Men ({formatCurrency(menTotal)}) + Women ({formatCurrency(womenTotal)})
            </p>
          </div>
          <p className="text-lg font-extrabold text-amber-300">{formatCurrency(grandTotal)}</p>
        </div>

        <button
          type="submit"
          className="w-full py-2.5 bg-emerald-700 hover:bg-emerald-800 text-white rounded-xl text-xs font-bold shadow"
        >
          {editingId ? 'Update Daily Wage Record' : 'Save Daily Wage Record'}
        </button>
      </form>

      <div className="bg-white rounded-2xl p-3 border border-slate-200 shadow-sm space-y-2.5">
        <div className="flex items-center justify-between">
          <h3 className="text-xs font-bold uppercase tracking-wider text-slate-600">
            Wage Log ({filteredLogs.length})
          </h3>
          <div className="flex gap-1.5">
            <button
              onClick={handleExportCSV}
              className="px-2.5 py-1 bg-slate-100 hover:bg-slate-200 text-slate-800 rounded-lg text-[11px] font-bold"
            >
              CSV
            </button>
            <button
              onClick={handleExportPDF}
              className="px-2.5 py-1 bg-emerald-50 hover:bg-emerald-100 text-emerald-800 border border-emerald-200 rounded-lg text-[11px] font-bold"
            >
              PDF
            </button>
          </div>
        </div>

        <div className="grid grid-cols-3 gap-1.5">
          <select
            value={filterCategory}
            onChange={(e) => setFilterCategory(e.target.value)}
            className="px-2 py-1.5 rounded-xl border border-slate-200 text-[11px] font-semibold bg-slate-50"
          >
            <option value="ALL">All Categories</option>
            {categories.map((c) => (
              <option key={c} value={c}>
                {c}
              </option>
            ))}
          </select>

          <select
            value={filterField}
            onChange={(e) => setFilterField(e.target.value)}
            className="px-2 py-1.5 rounded-xl border border-slate-200 text-[11px] font-semibold bg-slate-50"
          >
            <option value="ALL">All Fields</option>
            {fields.map((f) => (
              <option key={f} value={f}>
                {f}
              </option>
            ))}
          </select>

          <select
            value={filterStatus}
            onChange={(e) => setFilterStatus(e.target.value)}
            className="px-2 py-1.5 rounded-xl border border-slate-200 text-[11px] font-semibold bg-slate-50"
          >
            <option value="ALL">All Status</option>
            <option value="Pending">Pending</option>
            <option value="Paid">Paid</option>
          </select>
        </div>
      </div>

      <div className="space-y-2.5">
        {filteredLogs.length === 0 ? (
          <div className="bg-white rounded-2xl p-6 text-center text-xs text-slate-500 border border-slate-200">
            No daily wage entries match the selected filters in {selectedFY}.
          </div>
        ) : (
          filteredLogs.map((w) => {
            const mTot = w.menCount * w.menRate;
            const wTot = w.womenCount * w.womenRate;
            const dayTot = mTot + wTot;
            return (
              <div
                key={w.id}
                className={`bg-white rounded-2xl p-3.5 border shadow-sm space-y-2 ${
                  editingId === w.id ? 'border-emerald-600 ring-2 ring-emerald-200' : 'border-slate-200'
                }`}
              >
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-2">
                    <span className="text-xs font-extrabold text-slate-900">
                      {formatDateDisplay(w.date)}
                    </span>
                    <button
                      onClick={() =>
                        setWages((prev) =>
                          prev.map((item) =>
                            item.id === w.id
                              ? { ...item, status: item.status === 'Paid' ? 'Pending' : 'Paid' }
                              : item
                          )
                        )
                      }
                      className={`text-[10px] font-bold px-2 py-0.5 rounded-full ${
                        w.status === 'Paid'
                          ? 'bg-emerald-100 text-emerald-800'
                          : 'bg-amber-100 text-amber-800'
                      }`}
                    >
                      {w.status}
                    </button>
                  </div>
                  <div className="flex items-center gap-1.5">
                    <span className="text-sm font-extrabold text-emerald-900">
                      {formatCurrency(dayTot)}
                    </span>
                    <button
                      onClick={() => handleEdit(w)}
                      className="p-1.5 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-700"
                      title="Edit Entry"
                    >
                      <svg className="w-3.5 h-3.5" fill="none" stroke="currentColor" strokeWidth={2} viewBox="0 0 24 24">
                        <path strokeLinecap="round" strokeLinejoin="round" d="M15.232 5.232l3.536 3.536m-2.036-5.036a2.5 2.5 0 113.536 3.536L6.5 21.036H3v-3.572L16.732 3.732z" />
                      </svg>
                    </button>
                    {confirmDeleteId === w.id ? (
                      <button
                         onClick={() => {
							 setWages((prev) => prev.filter((item) => item.id !== w.id));
							 onDeleteWage?.(w.id);
                          if (editingId === w.id) resetForm();
                          setConfirmDeleteId(null);
                        }}
                        className="px-2 py-1 rounded-lg bg-rose-600 text-white text-[10px] font-bold"
                      >
                        Confirm
                      </button>
                    ) : (
                      <button
                        onClick={() => setConfirmDeleteId(w.id)}
                        className="p-1.5 rounded-lg bg-rose-50 hover:bg-rose-100 text-rose-600"
                        title="Delete Entry"
                      >
                        <svg className="w-3.5 h-3.5" fill="none" stroke="currentColor" strokeWidth={2} viewBox="0 0 24 24">
                          <path strokeLinecap="round" strokeLinejoin="round" d="M19 7l-.867 12.142A2 2 0 0116.138 21H7.862a2 2 0 01-1.995-1.858L5 7m5 4v6m4-6v6m1-10V4a1 1 0 00-1-1h-4a1 1 0 00-1 1v3M4 7h16" />
                        </svg>
                      </button>
                    )}
                  </div>
                </div>

                {w.menCount > 0 && (
                  <div className="bg-sky-50/80 border border-sky-100 rounded-xl p-2 text-[11px]">
                    <div className="flex justify-between font-bold text-sky-900">
                      <span>
                        Men: {w.menCount.toLocaleString('en-IN')} × {formatCurrency(w.menRate)}
                      </span>
                      <span>{formatCurrency(mTot)}</span>
                    </div>
                    <div className="flex flex-wrap gap-1 mt-1">
                      <span className="px-1.5 py-0.5 rounded bg-white text-sky-800 border border-sky-200 text-[10px] font-bold">
                        {w.menField}
                      </span>
                      <span className="px-1.5 py-0.5 rounded bg-sky-100 text-sky-900 text-[10px] font-semibold">
                        {w.menCategory}
                      </span>
                    </div>
                    {w.menDesc && <p className="text-slate-600 mt-1">{w.menDesc}</p>}
                  </div>
                )}

                {w.womenCount > 0 && (
                  <div className="bg-purple-50/80 border border-purple-100 rounded-xl p-2 text-[11px]">
                    <div className="flex justify-between font-bold text-purple-900">
                      <span>
                        Women: {w.womenCount.toLocaleString('en-IN')} × {formatCurrency(w.womenRate)}
                      </span>
                      <span>{formatCurrency(wTot)}</span>
                    </div>
                    <div className="flex flex-wrap gap-1 mt-1">
                      <span className="px-1.5 py-0.5 rounded bg-white text-purple-800 border border-purple-200 text-[10px] font-bold">
                        {w.womenField}
                      </span>
                      <span className="px-1.5 py-0.5 rounded bg-purple-100 text-purple-900 text-[10px] font-semibold">
                        {w.womenCategory}
                      </span>
                    </div>
                    {w.womenDesc && <p className="text-slate-600 mt-1">{w.womenDesc}</p>}
                  </div>
                )}
              </div>
            );
          })
        )}
      </div>
    </div>
  );
}

// ============================================================================
// 3. COCOA SALE RECORD MODULE
// ============================================================================
function CocoaSalesView({
  today,
  selectedFY,
  sales,
  setSales,
  onDeleteSale,
  sellers,
  setSellers,
  onOpenLightbox,
  onOpenPdf,
}) {
  const [editingId, setEditingId] = useState(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState(null);
  const [date, setDate] = useState(today);
  const [qtyKg, setQtyKg] = useState('');
  const [ratePerKg, setRatePerKg] = useState('');
  const [seller, setSeller] = useState('');
  const [notes, setNotes] = useState('');
  const [image, setImage] = useState('');

  const [addingSeller, setAddingSeller] = useState(false);
  const [newSellerText, setNewSellerText] = useState('');
  const [filterSeller, setFilterSeller] = useState('ALL');
  const [errorMsg, setErrorMsg] = useState('');

  const totalAmount = parseIndianNumber(qtyKg) * parseIndianNumber(ratePerKg);

  const handleImageUpload = (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => setImage(reader.result);
    reader.readAsDataURL(file);
  };

  const resetForm = () => {
    setEditingId(null);
    setDate(today);
    setQtyKg('');
    setRatePerKg('');
    setSeller('');
    setNotes('');
    setImage('');
    setErrorMsg('');
  };

  const handleAddSeller = () => {
    const trimmed = newSellerText.trim();
    if (trimmed) {
      if (!sellers.some((s) => s.toLowerCase() === trimmed.toLowerCase())) {
        setSellers((prev) => [...prev, trimmed]);
      }
      setSeller(trimmed);
    }
    setNewSellerText('');
    setAddingSeller(false);
  };

  const handleSubmit = (e) => {
    e.preventDefault();
    setErrorMsg('');

    if (!date || date > today) {
      setErrorMsg('Please select a valid date (today or back-dated only).');
      return;
    }
    const parsedQty = parseIndianNumber(qtyKg);
    const parsedRate = parseIndianNumber(ratePerKg);
    if (parsedQty <= 0 || parsedRate <= 0) {
      setErrorMsg('Quantity (Kgs) and Rate per Kg must be greater than zero.');
      return;
    }
    if (!seller) {
      setErrorMsg('Seller is mandatory. Please select or add a seller.');
      return;
    }
    if (!image) {
      setErrorMsg('Receipt / Weighbridge Photo is mandatory before saving a Cocoa Sale.');
      return;
    }

    const payload = {
      id: editingId || `c-${Date.now()}`,
      date,
      qtyKg: parsedQty,
      ratePerKg: parsedRate,
      seller,
      notes: notes.trim(),
      image,
    };

    if (editingId) {
      setSales((prev) => prev.map((item) => (item.id === editingId ? payload : item)));
    } else {
      setSales((prev) => [payload, ...prev]);
    }
    resetForm();
  };

  const handleEdit = (item) => {
    setEditingId(item.id);
    setDate(item.date);
    setQtyKg(formatIndianInput(item.qtyKg, true));
    setRatePerKg(formatIndianInput(item.ratePerKg, true));
    setSeller(item.seller);
    setNotes(item.notes || '');
    setImage(item.image || '');
    setErrorMsg('');
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const filteredSales = useMemo(() => {
    return sales.filter((s) => filterSeller === 'ALL' || s.seller === filterSeller);
  }, [sales, filterSeller]);

  const bannerQtyKg = useMemo(
    () => filteredSales.reduce((acc, s) => acc + Number(s.qtyKg || 0), 0),
    [filteredSales]
  );

  const bannerAmountReceived = useMemo(
    () => filteredSales.reduce((acc, s) => acc + Number(s.qtyKg || 0) * Number(s.ratePerKg || 0), 0),
    [filteredSales]
  );

  const fyTotalQtyKg = useMemo(
    () => sales.reduce((acc, s) => acc + Number(s.qtyKg || 0), 0),
    [sales]
  );

  const fyTotalAmountReceived = useMemo(
    () => sales.reduce((acc, s) => acc + Number(s.qtyKg || 0) * Number(s.ratePerKg || 0), 0),
    [sales]
  );

  const handleExportCSV = () => {
    const headers = ['Date', 'FY', 'Seller', 'Quantity (Kgs)', 'Rate / Kg', 'Total Amount', 'Notes'];
    const rows = filteredSales.map((s) => [
      s.date,
      getFYFromDate(s.date),
      s.seller,
      s.qtyKg,
      s.ratePerKg,
      s.qtyKg * s.ratePerKg,
      s.notes || '-',
    ]);
    downloadCSV(`NSR_Farms_Cocoa_Sales_${selectedFY}_${filterSeller}.csv`, headers, rows);
  };

  const handleExportPDF = () => {
    const sumKgs = filteredSales.reduce((acc, s) => acc + Number(s.qtyKg || 0), 0);
    const sumAmt = filteredSales.reduce((acc, s) => acc + s.qtyKg * s.ratePerKg, 0);
    const payload = {
      filename: `NSR_Farms_Cocoa_Sales_${selectedFY}_${filterSeller}.pdf`,
      title: `Cocoa Sale Ledger (${selectedFY})`,
      subtitle: `Seller Filter: ${filterSeller}`,
      summary: `Total Quantity: ${sumKgs.toLocaleString('en-IN')} Kgs | Total Revenue: ${formatPdfCurrency(sumAmt)}`,
      columns: ['Date', 'Seller', 'Qty (Kgs)', 'Rate/Kg', 'Total'],
      rows: filteredSales.map((s) => [
        formatDateDisplay(s.date),
        s.seller,
        `${s.qtyKg.toLocaleString('en-IN')} Kgs`,
        formatPdfCurrency(s.ratePerKg),
        formatPdfCurrency(s.qtyKg * s.ratePerKg),
      ]),
    };
    downloadPDFReportFile(payload);
    onOpenPdf(payload);
  };

  return (
    <div className="space-y-4">
      {/* COCOA SALES SUMMARY BANNER */}
      <div className="bg-gradient-to-br from-emerald-800 to-emerald-950 text-white rounded-2xl p-3.5 shadow space-y-2">
        <div className="flex items-center justify-between">
          <span className="text-[11px] font-bold uppercase tracking-wider text-emerald-200">
            Cocoa Sales Summary ({selectedFY})
          </span>
          <span className="text-[10px] font-bold bg-emerald-700/80 border border-emerald-500/40 text-emerald-100 px-2 py-0.5 rounded-full">
            {filterSeller === 'ALL'
              ? `${filteredSales.length} Batch${filteredSales.length === 1 ? '' : 'es'}`
              : `${filteredSales.length} Filtered Batch${filteredSales.length === 1 ? '' : 'es'}`}
          </span>
        </div>

        <div className="grid grid-cols-2 gap-2.5">
          <div className="bg-white/10 border border-emerald-600/40 rounded-xl p-2.5">
            <p className="text-[10px] text-emerald-200 font-semibold uppercase">Qty Sold</p>
            <p className="text-base font-extrabold text-amber-300 mt-0.5">
              {bannerQtyKg.toLocaleString('en-IN')} Kgs
            </p>
            {filterSeller !== 'ALL' && (
              <p className="text-[10px] text-emerald-300 mt-0.5">
                FY Total: {fyTotalQtyKg.toLocaleString('en-IN')} Kgs
              </p>
            )}
          </div>

          <div className="bg-white/10 border border-emerald-600/40 rounded-xl p-2.5">
            <p className="text-[10px] text-emerald-200 font-semibold uppercase">Amount Received</p>
            <p className="text-base font-extrabold text-white mt-0.5">
              {formatCurrency(bannerAmountReceived)}
            </p>
            {filterSeller !== 'ALL' && (
              <p className="text-[10px] text-emerald-300 mt-0.5">
                FY Total: {formatCurrency(fyTotalAmountReceived)}
              </p>
            )}
          </div>
        </div>
      </div>

      <form
        onSubmit={handleSubmit}
        className="bg-white rounded-2xl p-3.5 border border-slate-200 shadow-sm space-y-3"
      >
        <div className="flex items-center justify-between">
          <h2 className="text-sm font-bold text-slate-900">
            {editingId ? 'Edit Cocoa Sale Record' : 'New Cocoa Sale Record'}
          </h2>
          {editingId && (
            <button
              type="button"
              onClick={resetForm}
              className="text-xs font-semibold text-rose-600 underline"
            >
              Cancel Edit
            </button>
          )}
        </div>

        {errorMsg && (
          <div className="p-2.5 rounded-xl bg-rose-50 border border-rose-200 text-xs font-semibold text-rose-700">
            {errorMsg}
          </div>
        )}

        <div>
          <label className="block text-[11px] font-bold text-slate-600 mb-1">
            Sale Date (No Future) *
          </label>
          <div className="relative flex items-center">
                  <input
                    type="text"
                    inputMode="numeric"
                    placeholder="dd-mm-yyyy"
                    maxLength={10}
                    value={
                      /^\d{4}-\d{2}-\d{2}$/.test(date || "")
                        ? `${date.slice(8, 10)}-${date.slice(5, 7)}-${date.slice(0, 4)}`
                        : date || ""
                    }
                    onChange={(e) => {
                      const digits = e.target.value.replace(/\D/g, "").slice(0, 8);
                      let masked = digits;
                      if (digits.length > 4) {
                        masked = `${digits.slice(0, 2)}-${digits.slice(2, 4)}-${digits.slice(4)}`;
                      } else if (digits.length > 2) {
                        masked = `${digits.slice(0, 2)}-${digits.slice(2)}`;
                      }
                      const m = /^(\d{2})-(\d{2})-(\d{4})$/.exec(masked);
                      if (m) {
                        const iso = `${m[3]}-${m[2]}-${m[1]}`;
                        if (!today || iso <= today) setDate(iso);
                      } else {
                        setDate(masked);
                      }
                    }}
                    onBlur={(e) => {
                      const m = /^(\d{2})-(\d{2})-(\d{4})$/.exec(e.target.value.trim());
                      if (m) {
                        const iso = `${m[3]}-${m[2]}-${m[1]}`;
                        if (!today || iso <= today) setDate(iso);
                      }
                    }}
                    required
                    className="w-full pr-8 px-2.5 py-2 rounded-xl border border-slate-300 text-xs font-semibold"
                  />
                  <input
                    type="date"
                    max={today}
                    value={/^\d{4}-\d{2}-\d{2}$/.test(date || "") ? date : ""}
                    onChange={(e) => setDate(e.target.value)}
                    aria-label="Pick Sale Date"
                    className="absolute right-2 w-5 h-5 opacity-0 cursor-pointer"
                  />
                  <span className="pointer-events-none absolute right-2.5 text-xs text-slate-500">📅</span>
                </div>
        </div>

        <div className="grid grid-cols-2 gap-2.5">
          <div>
            <label className="block text-[11px] font-bold text-slate-600 mb-1">
              Quantity Sold (Kgs) *
            </label>
            <input
              type="text"
              inputMode="decimal"
              placeholder="e.g. 1,420"
              value={qtyKg}
              onChange={(e) => setQtyKg(formatIndianInput(e.target.value, true))}
              className="w-full px-2.5 py-2 rounded-xl border border-slate-300 text-xs font-bold"
            />
          </div>
          <div>
            <label className="block text-[11px] font-bold text-slate-600 mb-1">
              Rate per Kg (₹) *
            </label>
            <input
              type="text"
              inputMode="decimal"
              placeholder="e.g. 580"
              value={ratePerKg}
              onChange={(e) => setRatePerKg(formatIndianInput(e.target.value, true))}
              className="w-full px-2.5 py-2 rounded-xl border border-slate-300 text-xs font-bold"
            />
          </div>
        </div>

        <div className="bg-emerald-900 text-white rounded-2xl p-3 flex items-center justify-between">
          <div>
            <p className="text-[11px] text-emerald-200">Auto-Calculated Sale Value</p>
            <p className="text-[10px] text-emerald-300">
              {parseIndianNumber(qtyKg).toLocaleString('en-IN')} Kgs ×{' '}
              {formatCurrency(parseIndianNumber(ratePerKg))}/kg
            </p>
          </div>
          <p className="text-lg font-extrabold text-amber-300">{formatCurrency(totalAmount)}</p>
        </div>

        <div>
          <div className="flex items-center justify-between mb-1">
            <label className="text-[11px] font-bold text-slate-700">
              Seller / Buyer <span className="text-rose-600">*</span>
            </label>
            <button
              type="button"
              onClick={() => setAddingSeller(!addingSeller)}
              className="text-[11px] font-bold text-emerald-700"
            >
              + Add New Seller
            </button>
          </div>

          {addingSeller ? (
            <div className="flex gap-1.5">
              <input
                type="text"
                placeholder="Enter seller / buyer name..."
                value={newSellerText}
                onChange={(e) => setNewSellerText(e.target.value)}
                className="flex-1 px-2.5 py-2 rounded-xl border border-emerald-300 text-xs"
              />
              <button
                type="button"
                onClick={handleAddSeller}
                className="px-3 py-2 bg-emerald-700 text-white rounded-xl text-xs font-bold"
              >
                Save
              </button>
            </div>
          ) : (
            <select
              value={seller}
              onChange={(e) => setSeller(e.target.value)}
              className={`w-full px-2.5 py-2 rounded-xl border text-xs font-semibold bg-white ${
                !seller ? 'border-amber-400' : 'border-slate-300'
              }`}
            >
              <option value="">-- Select Seller (Required) * --</option>
              {sellers.map((s) => (
                <option key={s} value={s}>
                  {s}
                </option>
              ))}
            </select>
          )}
        </div>

        <div>
          <label className="block text-[11px] font-bold text-slate-700 mb-1">
            Receipt / Weighbridge Photo <span className="text-rose-600">*</span>
          </label>
          <input
            type="file"
            accept="image/*"
            onChange={handleImageUpload}
            className="w-full text-xs text-slate-600 file:mr-3 file:py-1.5 file:px-3 file:rounded-xl file:border-0 file:text-xs file:font-bold file:bg-emerald-50 file:text-emerald-800"
          />
          {image && (
            <div className="mt-2 flex items-center gap-2 bg-slate-50 p-2 rounded-xl border border-slate-200">
              <img
                src={image}
                alt="Weighbridge preview"
                className="w-14 h-14 object-cover rounded-lg border"
              />
              <div className="flex-1">
                <p className="text-[11px] font-bold text-emerald-700">Receipt Attached ✓</p>
                <button
                  type="button"
                  onClick={() => setImage('')}
                  className="text-[10px] text-rose-600 font-semibold underline"
                >
                  Remove Photo
                </button>
              </div>
            </div>
          )}
        </div>

        <div>
          <label className="block text-[11px] font-bold text-slate-600 mb-1">
            Batch / Moisture Notes (Optional)
          </label>
          <input
            type="text"
            placeholder="e.g. Grade A fermented beans, 6.8% moisture"
            value={notes}
            onChange={(e) => setNotes(e.target.value)}
            className="w-full px-2.5 py-2 rounded-xl border border-slate-300 text-xs"
          />
        </div>

        <button
          type="submit"
          className="w-full py-2.5 bg-emerald-700 hover:bg-emerald-800 text-white rounded-xl text-xs font-bold shadow"
        >
          {editingId ? 'Update Cocoa Sale' : 'Save Cocoa Sale'}
        </button>
      </form>

      <div className="bg-white rounded-2xl p-3 border border-slate-200 shadow-sm space-y-2">
        <div className="flex items-center justify-between">
          <h3 className="text-xs font-bold uppercase tracking-wider text-slate-600">
            Sales Log ({filteredSales.length})
          </h3>
          <div className="flex gap-1.5">
            <button
              onClick={handleExportCSV}
              className="px-2.5 py-1 bg-slate-100 text-slate-800 rounded-lg text-[11px] font-bold"
            >
              CSV
            </button>
            <button
              onClick={handleExportPDF}
              className="px-2.5 py-1 bg-emerald-50 text-emerald-800 border border-emerald-200 rounded-lg text-[11px] font-bold"
            >
              PDF
            </button>
          </div>
        </div>

        <select
          value={filterSeller}
          onChange={(e) => setFilterSeller(e.target.value)}
          className="w-full px-2.5 py-2 rounded-xl border border-slate-200 text-xs font-semibold bg-slate-50"
        >
          <option value="ALL">Filter by Seller: All Sellers</option>
          {sellers.map((s) => (
            <option key={s} value={s}>
              {s}
            </option>
          ))}
        </select>
      </div>

      <div className="space-y-2.5">
        {filteredSales.length === 0 ? (
          <div className="bg-white rounded-2xl p-6 text-center text-xs text-slate-500 border border-slate-200">
            No cocoa sale records found for {selectedFY}.
          </div>
        ) : (
          filteredSales.map((s) => {
            const total = s.qtyKg * s.ratePerKg;
            return (
              <div
                key={s.id}
                className="bg-white rounded-2xl p-3.5 border border-slate-200 shadow-sm flex gap-3 items-start"
              >
                {s.image && (
                  <img
                    src={s.image}
                    alt="Receipt"
                    onClick={() => onOpenLightbox(s.image)}
                    className="w-16 h-16 rounded-xl object-cover border border-slate-200 cursor-pointer shrink-0"
                  />
                )}
                <div className="flex-1 min-w-0">
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <span className="text-[11px] font-bold text-slate-500">
                        {formatDateDisplay(s.date)}
                      </span>
                      <h4 className="text-xs font-extrabold text-slate-900 truncate">{s.seller}</h4>
                    </div>
                    <div className="flex items-center gap-1 shrink-0">
                      <button
                        onClick={() => handleEdit(s)}
                        className="p-1.5 rounded-lg bg-slate-100 text-slate-700"
                        title="Edit Sale"
                      >
                        <svg className="w-3.5 h-3.5" fill="none" stroke="currentColor" strokeWidth={2} viewBox="0 0 24 24">
                          <path strokeLinecap="round" strokeLinejoin="round" d="M15.232 5.232l3.536 3.536m-2.036-5.036a2.5 2.5 0 113.536 3.536L6.5 21.036H3v-3.572L16.732 3.732z" />
                        </svg>
                      </button>
                      {confirmDeleteId === s.id ? (
                        <button
                          onClick={() => {
                            setSales((prev) => prev.filter((item) => item.id !== s.id));
							onDeleteSale?.(s.id);
                            if (editingId === s.id) resetForm();
                            setConfirmDeleteId(null);
                          }}
                          className="px-2 py-1 rounded-lg bg-rose-600 text-white text-[10px] font-bold"
                        >
                          Confirm
                        </button>
                      ) : (
                        <button
                          onClick={() => setConfirmDeleteId(s.id)}
                          className="p-1.5 rounded-lg bg-rose-50 hover:bg-rose-100 text-rose-600"
                          title="Delete Sale"
                        >
                          <svg className="w-3.5 h-3.5" fill="none" stroke="currentColor" strokeWidth={2} viewBox="0 0 24 24">
                            <path strokeLinecap="round" strokeLinejoin="round" d="M19 7l-.867 12.142A2 2 0 0116.138 21H7.862a2 2 0 01-1.995-1.858L5 7m5 4v6m4-6v6m1-10V4a1 1 0 00-1-1h-4a1 1 0 00-1 1v3M4 7h16" />
                          </svg>
                        </button>
                      )}
                    </div>
                  </div>
                  <div className="mt-1 flex items-center justify-between text-xs">
                    <span className="text-slate-600 font-semibold">
                      {s.qtyKg.toLocaleString('en-IN')} Kgs × {formatCurrency(s.ratePerKg)}
                    </span>
                    <span className="font-extrabold text-emerald-800">{formatCurrency(total)}</span>
                  </div>
                  {s.notes && <p className="text-[11px] text-slate-500 mt-1">{s.notes}</p>}
                </div>
              </div>
            );
          })
        )}
      </div>
    </div>
  );
}

// ============================================================================
// 4. EXPENSES MODULE
// ============================================================================
function ExpensesView({
  today,
  selectedFY,
  expenses,
  setExpenses,
  onDeleteExpense,
  fields,
  onAddField,
  farmCats,
  setFarmCats,
  homeCats,
  setHomeCats,
  onOpenLightbox,
  onOpenPdf,
}) {
  const [activeFolder, setActiveFolder] = useState('farm');
  const [editingId, setEditingId] = useState(null);
  const [date, setDate] = useState(today);
  const [field, setField] = useState('');
  const [category, setCategory] = useState(farmCats[0] || '');
  const [description, setDescription] = useState('');
  const [amount, setAmount] = useState('');
  const [image, setImage] = useState('');

  const [addingField, setAddingField] = useState(false);
  const [newFieldText, setNewFieldText] = useState('');
  const [addingCat, setAddingCat] = useState(false);
  const [newCatText, setNewCatText] = useState('');
  const [filterCat, setFilterCat] = useState('ALL');
  const [filterField, setFilterField] = useState('ALL');
  const [confirmDeleteId, setConfirmDeleteId] = useState(null);
  const [errorMsg, setErrorMsg] = useState('');

  const currentCats = activeFolder === 'farm' ? farmCats : homeCats;
  const setCurrentCats = activeFolder === 'farm' ? setFarmCats : setHomeCats;

  const switchFolder = (folder) => {
    setActiveFolder(folder);
    setEditingId(null);
    setConfirmDeleteId(null);
    setFilterCat('ALL');
    setFilterField('ALL');
    setField('');
    setCategory((folder === 'farm' ? farmCats[0] : homeCats[0]) || '');
    setDescription('');
    setAmount('');
    setImage('');
    setErrorMsg('');
  };

  const handleImageUpload = (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => setImage(reader.result);
    reader.readAsDataURL(file);
  };

  const handleAddFieldInline = () => {
    const created = onAddField(newFieldText);
    if (created) setField(created);
    setNewFieldText('');
    setAddingField(false);
  };

  const handleAddCatInline = () => {
    const trimmed = newCatText.trim();
    if (trimmed) {
      if (!currentCats.some((c) => c.toLowerCase() === trimmed.toLowerCase())) {
        setCurrentCats((prev) => [...prev, trimmed]);
      }
      setCategory(trimmed);
    }
    setNewCatText('');
    setAddingCat(false);
  };

  const handleSubmit = (e) => {
    e.preventDefault();
    setErrorMsg('');

    if (!date || date > today) {
      setErrorMsg('Please select a valid date (today or back-dated only).');
      return;
    }
    if (activeFolder === 'farm' && !field) {
      setErrorMsg('Field is mandatory for Farm Expenses. Please select a field.');
      return;
    }
    if (!category) {
      setErrorMsg('Please select an expense category.');
      return;
    }
    const parsedAmt = parseIndianNumber(amount);
    if (parsedAmt <= 0) {
      setErrorMsg('Amount must be greater than zero.');
      return;
    }

    const payload = {
      id: editingId || `e-${Date.now()}`,
      folder: activeFolder,
      date,
      field: activeFolder === 'farm' ? field : '',
      category,
      description: description.trim(),
      amount: parsedAmt,
      image,
    };

    if (editingId) {
      setExpenses((prev) => prev.map((item) => (item.id === editingId ? payload : item)));
    } else {
      setExpenses((prev) => [payload, ...prev]);
    }

    setEditingId(null);
    setDate(today);
    setField('');
    setDescription('');
    setAmount('');
    setImage('');
  };

  const handleEdit = (item) => {
    setActiveFolder(item.folder);
    setEditingId(item.id);
    setDate(item.date);
    setField(item.field || '');
    setCategory(item.category);
    setDescription(item.description || '');
    setAmount(formatIndianInput(item.amount, true));
    setImage(item.image || '');
    setErrorMsg('');
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const folderExpenses = useMemo(() => {
    return expenses.filter((e) => {
      if (e.folder !== activeFolder) return false;
      const catOk = filterCat === 'ALL' || e.category === filterCat;
      const fieldOk = activeFolder !== 'farm' || filterField === 'ALL' || e.field === filterField;
      return catOk && fieldOk;
    });
  }, [expenses, activeFolder, filterCat, filterField]);

  const farmTotal = useMemo(
    () =>
      expenses
        .filter((e) => e.folder === 'farm')
        .reduce((s, e) => s + Number(e.amount || 0), 0),
    [expenses]
  );

  const homeTotal = useMemo(
    () =>
      expenses
        .filter((e) => e.folder === 'home')
        .reduce((s, e) => s + Number(e.amount || 0), 0),
    [expenses]
  );

  const combinedTotal = farmTotal + homeTotal;

  const handleExportCSV = () => {
    const headers =
      activeFolder === 'farm'
        ? ['Date', 'FY', 'Folder', 'Field', 'Category', 'Description', 'Amount']
        : ['Date', 'FY', 'Folder', 'Category', 'Description', 'Amount'];
    const rows = folderExpenses.map((e) =>
      activeFolder === 'farm'
        ? [e.date, getFYFromDate(e.date), 'Farm', e.field, e.category, e.description, e.amount]
        : [e.date, getFYFromDate(e.date), 'Home', e.category, e.description, e.amount]
    );
    downloadCSV(`NSR_Farms_${activeFolder.toUpperCase()}_Expenses_${selectedFY}.csv`, headers, rows);
  };

  const handleExportPDF = () => {
    const sum = folderExpenses.reduce((s, e) => s + Number(e.amount || 0), 0);
    const payload = {
      filename: `NSR_Farms_${activeFolder.toUpperCase()}_Expenses_${selectedFY}.pdf`,
      title: `${activeFolder === 'farm' ? 'Farm' : 'Home'} Expenses Report (${selectedFY})`,
      subtitle: `Category: ${filterCat}${activeFolder === 'farm' ? ` | Field: ${filterField}` : ''}`,
      summary: `Total Records: ${folderExpenses.length} | Total Spend: ${formatPdfCurrency(sum)}`,
      columns:
        activeFolder === 'farm'
          ? ['Date', 'Field', 'Category', 'Description', 'Amount']
          : ['Date', 'Category', 'Description', 'Amount'],
      rows: folderExpenses.map((e) =>
        activeFolder === 'farm'
          ? [formatDateDisplay(e.date), e.field, e.category, e.description || '-', formatPdfCurrency(e.amount)]
          : [formatDateDisplay(e.date), e.category, e.description || '-', formatPdfCurrency(e.amount)]
      ),
    };
    downloadPDFReportFile(payload);
    onOpenPdf(payload);
  };

  return (
    <div className="space-y-4">
      {/* EXPENSES SUMMARY BANNER (FARM + HOME + COMBINED) */}
      <div className="bg-white rounded-2xl p-3.5 border border-slate-200 shadow-sm space-y-2.5">
        <div className="flex items-center justify-between">
          <span className="text-[11px] font-bold uppercase tracking-wider text-slate-500">
            Expenses Banner ({selectedFY})
          </span>
          <span className="text-xs font-extrabold text-rose-700 bg-rose-50 border border-rose-200 px-2.5 py-0.5 rounded-full">
            Total: {formatCurrency(combinedTotal)}
          </span>
        </div>

        <div className="grid grid-cols-2 gap-2.5">
          <div className="bg-emerald-50/80 border border-emerald-200 rounded-xl p-2.5">
            <span className="text-[10px] font-bold uppercase text-emerald-800 block">
              Farm Expenses
            </span>
            <span className="text-sm font-extrabold text-slate-900 mt-0.5 block">
              {formatCurrency(farmTotal)}
            </span>
          </div>

          <div className="bg-indigo-50/80 border border-indigo-200 rounded-xl p-2.5">
            <span className="text-[10px] font-bold uppercase text-indigo-800 block">
              Home Expenses
            </span>
            <span className="text-sm font-extrabold text-slate-900 mt-0.5 block">
              {formatCurrency(homeTotal)}
            </span>
          </div>
        </div>
      </div>

      <div className="grid grid-cols-2 gap-2 bg-slate-200/80 p-1.5 rounded-2xl">
        <button
          onClick={() => switchFolder('farm')}
          className={`py-2.5 px-3 rounded-xl text-xs font-extrabold transition-all ${
            activeFolder === 'farm'
              ? 'bg-emerald-800 text-white shadow'
              : 'text-slate-700 hover:bg-white/60'
          }`}
        >
          Farm Expenses ({formatCurrency(farmTotal)})
        </button>
        <button
          onClick={() => switchFolder('home')}
          className={`py-2.5 px-3 rounded-xl text-xs font-extrabold transition-all ${
            activeFolder === 'home'
              ? 'bg-indigo-800 text-white shadow'
              : 'text-slate-700 hover:bg-white/60'
          }`}
        >
          Home Expenses ({formatCurrency(homeTotal)})
        </button>
      </div>

      <form
        onSubmit={handleSubmit}
        className="bg-white rounded-2xl p-3.5 border border-slate-200 shadow-sm space-y-3"
      >
        <div className="flex items-center justify-between">
          <h2 className="text-sm font-bold text-slate-900">
            {editingId
              ? `Edit ${activeFolder === 'farm' ? 'Farm' : 'Home'} Expense`
              : `New ${activeFolder === 'farm' ? 'Farm' : 'Home'} Expense`}
          </h2>
          {editingId && (
            <button
              type="button"
              onClick={() => {
                setEditingId(null);
                setField('');
                setDescription('');
                setAmount('');
                setImage('');
              }}
              className="text-xs font-semibold text-rose-600 underline"
            >
              Cancel Edit
            </button>
          )}
        </div>

        {errorMsg && (
          <div className="p-2.5 rounded-xl bg-rose-50 border border-rose-200 text-xs font-semibold text-rose-700">
            {errorMsg}
          </div>
        )}

        <div className="grid grid-cols-2 gap-2.5">
          <div>
            <label className="block text-[11px] font-bold text-slate-600 mb-1">Date *</label>
<div className="relative flex items-center">
                  <input
                    type="text"
                    inputMode="numeric"
                    placeholder="dd-mm-yyyy"
                    maxLength={10}
                    value={
                      /^\d{4}-\d{2}-\d{2}$/.test(date || "")
                        ? `${date.slice(8, 10)}-${date.slice(5, 7)}-${date.slice(0, 4)}`
                        : date || ""
                    }
                    onChange={(e) => {
                      const digits = e.target.value.replace(/\D/g, "").slice(0, 8);
                      let masked = digits;
                      if (digits.length > 4) {
                        masked = `${digits.slice(0, 2)}-${digits.slice(2, 4)}-${digits.slice(4)}`;
                      } else if (digits.length > 2) {
                        masked = `${digits.slice(0, 2)}-${digits.slice(2)}`;
                      }
                      const m = /^(\d{2})-(\d{2})-(\d{4})$/.exec(masked);
                      if (m) {
                        const iso = `${m[3]}-${m[2]}-${m[1]}`;
                        if (!today || iso <= today) setDate(iso);
                      } else {
                        setDate(masked);
                      }
                    }}
                    onBlur={(e) => {
                      const m = /^(\d{2})-(\d{2})-(\d{4})$/.exec(e.target.value.trim());
                      if (m) {
                        const iso = `${m[3]}-${m[2]}-${m[1]}`;
                        if (!today || iso <= today) setDate(iso);
                      }
                    }}
                    required
                    className="w-full pr-8 px-2.5 py-2 rounded-xl border border-slate-300 text-xs font-semibold"
                  />
                  <input
                    type="date"
                    max={today}
                    value={/^\d{4}-\d{2}-\d{2}$/.test(date || "") ? date : ""}
                    onChange={(e) => setDate(e.target.value)}
                    aria-label="Pick Expense Date"
                    className="absolute right-2 w-5 h-5 opacity-0 cursor-pointer"
                  />
                  <span className="pointer-events-none absolute right-2.5 text-xs text-slate-500">📅</span>
                </div>
				</div>
          <div>
            <label className="block text-[11px] font-bold text-slate-600 mb-1">Amount (₹) *</label>
            <input
              type="text"
              inputMode="decimal"
              placeholder="e.g. 1,45,000"
              value={amount}
              onChange={(e) => setAmount(formatIndianInput(e.target.value, true))}
              className="w-full px-2.5 py-2 rounded-xl border border-slate-300 text-xs font-bold"
            />
          </div>
        </div>

        {activeFolder === 'farm' && (
          <div>
            <div className="flex items-center justify-between mb-1">
              <label className="text-[11px] font-bold text-slate-700">
                Field <span className="text-rose-600">*</span>
              </label>
              <button
                type="button"
                onClick={() => setAddingField(!addingField)}
                className="text-[11px] font-bold text-emerald-700"
              >
                + New Field
              </button>
            </div>

            {addingField ? (
              <div className="flex gap-1.5">
                <input
                  type="text"
                  placeholder="Enter new field name..."
                  value={newFieldText}
                  onChange={(e) => setNewFieldText(e.target.value)}
                  className="flex-1 px-2.5 py-2 rounded-xl border border-emerald-300 text-xs"
                />
                <button
                  type="button"
                  onClick={handleAddFieldInline}
                  className="px-3 py-2 bg-emerald-700 text-white rounded-xl text-xs font-bold"
                >
                  Add
                </button>
              </div>
            ) : (
              <select
                value={field}
                onChange={(e) => setField(e.target.value)}
                className={`w-full px-2.5 py-2 rounded-xl border text-xs font-semibold bg-white ${
                  !field ? 'border-amber-400' : 'border-slate-300'
                }`}
              >
                <option value="">-- Select Field (Required) * --</option>
                {fields.map((f) => (
                  <option key={f} value={f}>
                    {f}
                  </option>
                ))}
              </select>
            )}
          </div>
        )}

        <div>
          <div className="flex items-center justify-between mb-1">
            <label className="text-[11px] font-bold text-slate-600">Expense Category *</label>
            <button
              type="button"
              onClick={() => setAddingCat(!addingCat)}
              className="text-[11px] font-bold text-emerald-700"
            >
              + New Category
            </button>
          </div>
          {addingCat ? (
            <div className="flex gap-1.5">
              <input
                type="text"
                placeholder="New expense category..."
                value={newCatText}
                onChange={(e) => setNewCatText(e.target.value)}
                className="flex-1 px-2.5 py-2 rounded-xl border border-emerald-300 text-xs"
              />
              <button
                type="button"
                onClick={handleAddCatInline}
                className="px-3 py-2 bg-emerald-700 text-white rounded-xl text-xs font-bold"
              >
                Save
              </button>
            </div>
          ) : (
            <select
              value={category}
              onChange={(e) => setCategory(e.target.value)}
              className="w-full px-2.5 py-2 rounded-xl border border-slate-300 text-xs font-semibold bg-white"
            >
              {currentCats.map((c) => (
                <option key={c} value={c}>
                  {c}
                </option>
              ))}
            </select>
          )}
        </div>

        <div>
          <label className="block text-[11px] font-bold text-slate-600 mb-1">Description</label>
          <input
            type="text"
            placeholder="Enter expense details..."
            value={description}
            onChange={(e) => setDescription(e.target.value)}
            className="w-full px-2.5 py-2 rounded-xl border border-slate-300 text-xs"
          />
        </div>

        <div>
          <label className="block text-[11px] font-bold text-slate-600 mb-1">
            Bill / Receipt Photo (Optional)
          </label>
          <input
            type="file"
            accept="image/*"
            onChange={handleImageUpload}
            className="w-full text-xs text-slate-600 file:mr-3 file:py-1.5 file:px-3 file:rounded-xl file:border-0 file:text-xs file:font-bold file:bg-slate-100 file:text-slate-800"
          />
          {image && (
            <div className="mt-2 flex items-center gap-2">
              <img src={image} alt="Bill" className="w-12 h-12 rounded-lg object-cover border" />
              <button
                type="button"
                onClick={() => setImage('')}
                className="text-[11px] text-rose-600 font-semibold underline"
              >
                Remove
              </button>
            </div>
          )}
        </div>

        <button
          type="submit"
          className={`w-full py-2.5 text-white rounded-xl text-xs font-bold shadow ${
            activeFolder === 'farm' ? 'bg-emerald-700' : 'bg-indigo-700'
          }`}
        >
          {editingId ? 'Update Expense' : 'Save Expense'}
        </button>
      </form>

      <div className="bg-white rounded-2xl p-3 border border-slate-200 shadow-sm space-y-2">
        <div className="flex items-center justify-between">
          <h3 className="text-xs font-bold uppercase tracking-wider text-slate-600">
            {activeFolder === 'farm' ? 'Farm' : 'Home'} Log ({folderExpenses.length})
          </h3>
          <div className="flex gap-1.5">
            <button
              onClick={handleExportCSV}
              className="px-2.5 py-1 bg-slate-100 text-slate-800 rounded-lg text-[11px] font-bold"
            >
              CSV
            </button>
            <button
              onClick={handleExportPDF}
              className="px-2.5 py-1 bg-emerald-50 text-emerald-800 border border-emerald-200 rounded-lg text-[11px] font-bold"
            >
              PDF
            </button>
          </div>
        </div>

        <div className={`grid ${activeFolder === 'farm' ? 'grid-cols-2' : 'grid-cols-1'} gap-2`}>
          <select
            value={filterCat}
            onChange={(e) => setFilterCat(e.target.value)}
            className="px-2.5 py-1.5 rounded-xl border border-slate-200 text-xs font-semibold bg-slate-50"
          >
            <option value="ALL">All Categories</option>
            {currentCats.map((c) => (
              <option key={c} value={c}>
                {c}
              </option>
            ))}
          </select>

          {activeFolder === 'farm' && (
            <select
              value={filterField}
              onChange={(e) => setFilterField(e.target.value)}
              className="px-2.5 py-1.5 rounded-xl border border-slate-200 text-xs font-semibold bg-slate-50"
            >
              <option value="ALL">All Fields</option>
              {fields.map((f) => (
                <option key={f} value={f}>
                  {f}
                </option>
              ))}
            </select>
          )}
        </div>
      </div>

      <div className="space-y-2.5">
        {folderExpenses.length === 0 ? (
          <div className="bg-white rounded-2xl p-6 text-center text-xs text-slate-500 border border-slate-200">
            No {activeFolder} expenses logged for {selectedFY}.
          </div>
        ) : (
          folderExpenses.map((e) => (
            <div
              key={e.id}
              className="bg-white rounded-2xl p-3.5 border border-slate-200 shadow-sm flex gap-3 items-start"
            >
              {e.image && (
                <img
                  src={e.image}
                  alt="Receipt"
                  onClick={() => onOpenLightbox(e.image)}
                  className="w-14 h-14 rounded-xl object-cover border cursor-pointer shrink-0"
                />
              )}
              <div className="flex-1 min-w-0">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[11px] font-bold text-slate-500">
                    {formatDateDisplay(e.date)}
                  </span>
                  <div className="flex items-center gap-1.5">
                    <span className="text-xs font-extrabold text-rose-700">
                      {formatCurrency(e.amount)}
                    </span>
                    <button
                      onClick={() => handleEdit(e)}
                      className="p-1 rounded-lg bg-slate-100 text-slate-700"
                      title="Edit"
                    >
                      <svg className="w-3.5 h-3.5" fill="none" stroke="currentColor" strokeWidth={2} viewBox="0 0 24 24">
                        <path strokeLinecap="round" strokeLinejoin="round" d="M15.232 5.232l3.536 3.536m-2.036-5.036a2.5 2.5 0 113.536 3.536L6.5 21.036H3v-3.572L16.732 3.732z" />
                      </svg>
                    </button>
                    {confirmDeleteId === e.id ? (
                      <button
                        onClick={() => {
                          setExpenses((prev) => prev.filter((item) => item.id !== e.id));
						  onDeleteExpense?.(e.id);
                          if (editingId === e.id) {
                            setEditingId(null);
                            setDate(today);
                            setField('');
                            setDescription('');
                            setAmount('');
                            setImage('');
                            setErrorMsg('');
                          }
                          setConfirmDeleteId(null);
                        }}
                        className="px-2 py-0.5 rounded bg-rose-600 text-white text-[10px] font-bold"
                      >
                        Confirm
                      </button>
                    ) : (
                      <button
                        onClick={() => setConfirmDeleteId(e.id)}
                        className="p-1 rounded-lg bg-rose-50 text-rose-600"
                        title="Delete"
                      >
                        <svg className="w-3.5 h-3.5" fill="none" stroke="currentColor" strokeWidth={2} viewBox="0 0 24 24">
                          <path strokeLinecap="round" strokeLinejoin="round" d="M19 7l-.867 12.142A2 2 0 0116.138 21H7.862a2 2 0 01-1.995-1.858L5 7m5 4v6m4-6v6m1-10V4a1 1 0 00-1-1h-4a1 1 0 00-1 1v3M4 7h16" />
                        </svg>
                      </button>
                    )}
                  </div>
                </div>

                <div className="flex flex-wrap gap-1 mt-1">
                  {e.field && (
                    <span className="px-1.5 py-0.5 rounded bg-emerald-50 text-emerald-800 border border-emerald-200 text-[10px] font-bold">
                      {e.field}
                    </span>
                  )}
                  <span className="px-1.5 py-0.5 rounded bg-slate-100 text-slate-800 text-[10px] font-semibold">
                    {e.category}
                  </span>
                </div>
                {e.description && <p className="text-xs text-slate-700 mt-1">{e.description}</p>}
              </div>
            </div>
          ))
        )}
      </div>
    </div>
  );
}

// ============================================================================
// 5. EMPLOYEES MODULE (WITH EDIT EMPLOYEE FOLDER + EDIT SALARY & ABSENCE LOGS)
// ============================================================================
function EmployeesView({ today, employees, setEmployees, onDeleteEmployee, onTriggerMessage, onOpenPdf }) {
  const [selectedEmpId, setSelectedEmpId] = useState(employees[0]?.id || null);
  const [showNewEmpForm, setShowNewEmpForm] = useState(false);
  const [isEditingEmpFolder, setIsEditingEmpFolder] = useState(false);
  const [confirmDeleteEmpId, setConfirmDeleteEmpId] = useState(null);
  const [confirmDeleteLogId, setConfirmDeleteLogId] = useState(null);

  // New Employee Form State
  const [name, setName] = useState('');
  const [phone, setPhone] = useState('');
  const [sameWhatsapp, setSameWhatsapp] = useState(true);
  const [whatsappPhone, setWhatsappPhone] = useState('');
  const [doj, setDoj] = useState(today);
  const [yearlySalary, setYearlySalary] = useState('');
  const [role, setRole] = useState('');

  // Edit Employee Folder State
  const [editEmpName, setEditEmpName] = useState('');
  const [editEmpPhone, setEditEmpPhone] = useState('');
  const [editEmpSameWa, setEditEmpSameWa] = useState(true);
  const [editEmpWaPhone, setEditEmpWaPhone] = useState('');
  const [editEmpDoj, setEditEmpDoj] = useState(today);
  const [editEmpYearlySal, setEditEmpYearlySal] = useState('');
  const [editEmpRole, setEditEmpRole] = useState('');

  const [subTab, setSubTab] = useState('salary');

  // Salary Log Form State
  const [editingSalId, setEditingSalId] = useState(null);
  const [salDate, setSalDate] = useState(today);
  const [salAmount, setSalAmount] = useState('');
  const [salReason, setSalReason] = useState('');

  // Absence Log Form State
  const [editingAbsId, setEditingAbsId] = useState(null);
  const [firstAbsentDate, setFirstAbsentDate] = useState(today);
  const [returnDate, setReturnDate] = useState(today);
  const [absReason, setAbsReason] = useState('');

  const selectedEmp = employees.find((e) => e.id === selectedEmpId) || employees[0] || null;
  const computedAbsentDays = Math.max(0, calcDaysBetween(firstAbsentDate, returnDate));

  const resetSalaryForm = () => {
    setEditingSalId(null);
    setSalDate(today);
    setSalAmount('');
    setSalReason('');
  };

  const resetAbsenceForm = () => {
    setEditingAbsId(null);
    setFirstAbsentDate(today);
    setReturnDate(today);
    setAbsReason('');
  };

  const startEditEmployeeFolder = (emp) => {
    if (!emp) return;
    setIsEditingEmpFolder(true);
    setEditEmpName(emp.name);
    setEditEmpPhone(emp.phone);
    setEditEmpSameWa(emp.sameWhatsapp !== false);
    setEditEmpWaPhone(emp.whatsappPhone || emp.phone);
    setEditEmpDoj(emp.doj);
    setEditEmpYearlySal(formatIndianInput(emp.yearlySalary));
    setEditEmpRole(emp.role || '');
  };

  const handleSaveEmployeeFolder = (e) => {
    e.preventDefault();
    if (!selectedEmp) return;
    const parsedSalary = parseIndianNumber(editEmpYearlySal);
    if (!editEmpName.trim() || !editEmpPhone.trim() || !editEmpDoj || parsedSalary <= 0) return;

    const cleanPhone = editEmpPhone.trim();
    const targetWa = editEmpSameWa ? cleanPhone : editEmpWaPhone.trim() || cleanPhone;

    setEmployees((prev) =>
      prev.map((emp) =>
        emp.id === selectedEmp.id
          ? {
              ...emp,
              name: editEmpName.trim(),
              phone: cleanPhone,
              sameWhatsapp: editEmpSameWa,
              whatsappPhone: targetWa,
              doj: editEmpDoj,
              yearlySalary: parsedSalary,
              role: editEmpRole.trim() || 'Farm Staff',
            }
          : emp
      )
    );
    setIsEditingEmpFolder(false);
  };

  const handleOnboardEmployee = (e) => {
    e.preventDefault();
    const parsedSalary = parseIndianNumber(yearlySalary);
    if (!name.trim() || !phone.trim() || !doj || parsedSalary <= 0) return;
    const targetWa = sameWhatsapp ? phone.trim() : whatsappPhone.trim() || phone.trim();
    const newEmp = {
      id: `emp-${Date.now()}`,
      name: name.trim(),
      phone: phone.trim(),
      sameWhatsapp,
      whatsappPhone: targetWa,
      doj,
      yearlySalary: parsedSalary,
      role: role.trim() || 'Farm Staff',
      salaryLogs: [],
      absenceLogs: [],
    };
    setEmployees((prev) => [newEmp, ...prev]);
    setSelectedEmpId(newEmp.id);
    setIsEditingEmpFolder(false);
    setShowNewEmpForm(false);

    const expiry = addOneYear(doj);
    onTriggerMessage({
      title: 'Employee Onboarding Confirmation',
      recipientName: newEmp.name,
      phone: targetWa,
      body: `Namaste ${newEmp.name},\nWelcome to NSR Farms Team!\n• Role: ${newEmp.role}\n• Date of Joining: ${formatDateDisplay(
        doj
      )}\n• 1-Year Tenure Valid Till: ${formatDateDisplay(expiry)}\n• Agreed Yearly Salary: ${formatCurrency(
        newEmp.yearlySalary
      )}`,
    });

    setName('');
    setPhone('');
    setSameWhatsapp(true);
    setWhatsappPhone('');
    setYearlySalary('');
    setRole('');
  };

  const handleDeleteEmployeeFolder = (empId) => {
    const remaining = employees.filter((e) => e.id !== empId);
    setEmployees(remaining);
	onDeleteEmployee?.(empId);
    setSelectedEmpId(remaining[0]?.id || null);
    setIsEditingEmpFolder(false);
    setConfirmDeleteEmpId(null);
  };

  const handleSaveSalary = (e) => {
    e.preventDefault();
    const parsedAmt = parseIndianNumber(salAmount);
    if (!selectedEmp || parsedAmt <= 0) return;

    if (editingSalId) {
      const updatedLogs = selectedEmp.salaryLogs.map((l) =>
        l.id === editingSalId
          ? {
              ...l,
              date: salDate,
              amount: parsedAmt,
              reason: salReason.trim() || 'Salary disbursal',
            }
          : l
      );
      setEmployees((prev) =>
        prev.map((emp) => (emp.id === selectedEmp.id ? { ...emp, salaryLogs: updatedLogs } : emp))
      );
      resetSalaryForm();
      return;
    }

    const entry = {
      id: `sal-${Date.now()}`,
      date: salDate,
      amount: parsedAmt,
      reason: salReason.trim() || 'Salary disbursal',
    };
    const updatedLogs = [entry, ...selectedEmp.salaryLogs];
    const totalPaid = updatedLogs.reduce((s, l) => s + Number(l.amount || 0), 0);
    const remaining = selectedEmp.yearlySalary - totalPaid;

    setEmployees((prev) =>
      prev.map((emp) => (emp.id === selectedEmp.id ? { ...emp, salaryLogs: updatedLogs } : emp))
    );

    onTriggerMessage({
      title: 'Salary Payment Alert',
      recipientName: selectedEmp.name,
      phone: selectedEmp.whatsappPhone,
      body: `Namaste ${selectedEmp.name},\nNSR Farms Salary Payment Recorded:\n• Date: ${formatDateDisplay(
        salDate
      )}\n• Amount Given: ${formatCurrency(entry.amount)}\n• Reason: ${
        entry.reason
      }\n• Total Paid in Tenure: ${formatCurrency(totalPaid)}\n• Remaining Yearly Balance: ${formatCurrency(
        remaining
      )}`,
    });

    resetSalaryForm();
  };

  const handleEditSalaryLog = (log) => {
    setEditingSalId(log.id);
    setSalDate(log.date);
    setSalAmount(formatIndianInput(log.amount, true));
    setSalReason(log.reason || '');
  };

  const handleDeleteSalaryLog = (salId) => {
    if (!selectedEmp) return;
    setEmployees((prev) =>
      prev.map((emp) =>
        emp.id === selectedEmp.id
          ? { ...emp, salaryLogs: emp.salaryLogs.filter((l) => l.id !== salId) }
          : emp
      )
    );
    if (editingSalId === salId) resetSalaryForm();
    setConfirmDeleteLogId(null);
  };

  const handleSaveAbsence = (e) => {
    e.preventDefault();
    if (!selectedEmp || !firstAbsentDate || !returnDate || returnDate < firstAbsentDate) return;
    const days = calcDaysBetween(firstAbsentDate, returnDate);

    if (editingAbsId) {
      const updatedAbs = selectedEmp.absenceLogs.map((a) =>
        a.id === editingAbsId
          ? {
              ...a,
              firstAbsentDate,
              returnDate,
              days,
              reason: absReason.trim() || 'Personal leave',
            }
          : a
      );
      setEmployees((prev) =>
        prev.map((emp) => (emp.id === selectedEmp.id ? { ...emp, absenceLogs: updatedAbs } : emp))
      );
      resetAbsenceForm();
      return;
    }

    const entry = {
      id: `abs-${Date.now()}`,
      firstAbsentDate,
      returnDate,
      days,
      reason: absReason.trim() || 'Personal leave',
    };
    const updatedAbs = [entry, ...selectedEmp.absenceLogs];
    setEmployees((prev) =>
      prev.map((emp) => (emp.id === selectedEmp.id ? { ...emp, absenceLogs: updatedAbs } : emp))
    );

    onTriggerMessage({
      title: 'Absence Record Notification',
      recipientName: selectedEmp.name,
      phone: selectedEmp.whatsappPhone,
      body: `Namaste ${selectedEmp.name},\nYour absence at NSR Farms has been logged:\n• First Absent Date: ${formatDateDisplay(
        firstAbsentDate
      )}\n• Returned to Work: ${formatDateDisplay(
        returnDate
      )}\n• Total Absent Days: ${days} day(s)\n• Reason: ${entry.reason}`,
    });

    resetAbsenceForm();
  };

  const handleEditAbsenceLog = (abs) => {
    setEditingAbsId(abs.id);
    setFirstAbsentDate(abs.firstAbsentDate);
    setReturnDate(abs.returnDate);
    setAbsReason(abs.reason || '');
  };

  const handleDeleteAbsenceLog = (absId) => {
    if (!selectedEmp) return;
    setEmployees((prev) =>
      prev.map((emp) =>
        emp.id === selectedEmp.id
          ? { ...emp, absenceLogs: emp.absenceLogs.filter((a) => a.id !== absId) }
          : emp
      )
    );
    if (editingAbsId === absId) resetAbsenceForm();
    setConfirmDeleteLogId(null);
  };

  const handleRenewTenure = () => {
    if (!selectedEmp) return;
    const nextDoj = addOneYear(selectedEmp.doj);
    setEmployees((prev) =>
      prev.map((emp) =>
        emp.id === selectedEmp.id ? { ...emp, doj: nextDoj, salaryLogs: [], absenceLogs: [] } : emp
      )
    );
    onTriggerMessage({
      title: '1-Year Tenure Renewed',
      recipientName: selectedEmp.name,
      phone: selectedEmp.whatsappPhone,
      body: `Namaste ${selectedEmp.name},\nYour NSR Farms employment tenure has been renewed for another year starting ${formatDateDisplay(
        nextDoj
      )} through ${formatDateDisplay(addOneYear(nextDoj))}.`,
    });
  };

  return (
    <div className="space-y-3.5">
      <div className="flex items-center justify-between">
        <h2 className="text-sm font-bold text-slate-900">Employee Folders ({employees.length})</h2>
        <button
          onClick={() => {
            setShowNewEmpForm(!showNewEmpForm);
            setIsEditingEmpFolder(false);
          }}
          className="px-3 py-1.5 bg-emerald-800 text-white rounded-xl text-xs font-bold shadow"
        >
          {showNewEmpForm ? 'Close Form' : '+ Onboard Employee'}
        </button>
      </div>

      {showNewEmpForm && (
        <form
          onSubmit={handleOnboardEmployee}
          className="bg-white rounded-2xl p-3.5 border border-emerald-200 shadow-sm space-y-2.5"
        >
          <h3 className="text-xs font-extrabold text-emerald-900 uppercase">
            Onboard New Employee
          </h3>
          <div className="grid grid-cols-2 gap-2">
            <div>
              <label className="block text-[11px] font-bold text-slate-600 mb-1">Full Name *</label>
              <input
                type="text"
                required
                placeholder="e.g. Srinu V."
                value={name}
                onChange={(e) => setName(e.target.value)}
                className="w-full px-2.5 py-2 rounded-xl border border-slate-300 text-xs"
              />
            </div>
            <div>
              <label className="block text-[11px] font-bold text-slate-600 mb-1">
                Phone Number *
              </label>
              <input
                type="tel"
                required
                placeholder="10-digit mobile"
                value={phone}
                onChange={(e) => setPhone(e.target.value)}
                className="w-full px-2.5 py-2 rounded-xl border border-slate-300 text-xs"
              />
            </div>
          </div>

          <div className="bg-emerald-50 border border-emerald-200 rounded-xl p-2.5 space-y-2">
            <div className="flex items-center justify-between">
              <span className="text-[11px] font-bold text-emerald-900">
                Is this the same number for WhatsApp?
              </span>
              <div className="flex gap-1">
                <button
                  type="button"
                  onClick={() => setSameWhatsapp(true)}
                  className={`px-2.5 py-1 rounded-lg text-[11px] font-bold ${
                    sameWhatsapp ? 'bg-emerald-700 text-white' : 'bg-white text-slate-700'
                  }`}
                >
                  Yes
                </button>
                <button
                  type="button"
                  onClick={() => setSameWhatsapp(false)}
                  className={`px-2.5 py-1 rounded-lg text-[11px] font-bold ${
                    !sameWhatsapp ? 'bg-emerald-700 text-white' : 'bg-white text-slate-700'
                  }`}
                >
                  No (Alt)
                </button>
              </div>
            </div>
            {!sameWhatsapp && (
              <input
                type="tel"
                placeholder="Enter WhatsApp / Alternative Number *"
                value={whatsappPhone}
                onChange={(e) => setWhatsappPhone(e.target.value)}
                required
                className="w-full px-2.5 py-1.5 rounded-xl border border-emerald-300 text-xs bg-white"
              />
            )}
          </div>

          <div className="grid grid-cols-2 gap-2">
            <div>
              <label className="block text-[11px] font-bold text-slate-600 mb-1">
                Date of Joining *
              </label>
              <div className="relative flex items-center">
                  <input
                    type="text"
                    inputMode="numeric"
                    placeholder="dd-mm-yyyy"
                    maxLength={10}
                    value={
                      /^\d{4}-\d{2}-\d{2}$/.test(doj || "")
                        ? `${doj.slice(8, 10)}-${doj.slice(5, 7)}-${doj.slice(0, 4)}`
                        : doj || ""
                    }
                    onChange={(e) => {
                      const digits = e.target.value.replace(/\D/g, "").slice(0, 8);
                      let masked = digits;
                      if (digits.length > 4) {
                        masked = `${digits.slice(0, 2)}-${digits.slice(2, 4)}-${digits.slice(4)}`;
                      } else if (digits.length > 2) {
                        masked = `${digits.slice(0, 2)}-${digits.slice(2)}`;
                      }
                      const m = /^(\d{2})-(\d{2})-(\d{4})$/.exec(masked);
                      if (m) {
                        setDoj(`${m[3]}-${m[2]}-${m[1]}`);
                      } else {
                        setDoj(masked);
                      }
                    }}
                    onBlur={(e) => {
                      const m = /^(\d{2})-(\d{2})-(\d{4})$/.exec(e.target.value.trim());
                      if (m) {
                        setDoj(`${m[3]}-${m[2]}-${m[1]}`);
                      }
                    }}
                    required
                    className="w-full pr-8 px-2.5 py-2 rounded-xl border border-slate-300 text-xs font-semibold"
                  />
                  <input
                    type="date"
                    value={/^\d{4}-\d{2}-\d{2}$/.test(doj || "") ? doj : ""}
                    onChange={(e) => setDoj(e.target.value)}
                    aria-label="Pick Date of Joining"
                    className="absolute right-2 w-5 h-5 opacity-0 cursor-pointer"
                  />
                  <span className="pointer-events-none absolute right-2.5 text-xs text-slate-500">📅</span>
                </div>
            </div>
            <div>
              <label className="block text-[11px] font-bold text-slate-600 mb-1">
                Yearly Salary (₹) *
              </label>
              <input
                type="text"
                inputMode="numeric"
                required
                placeholder="e.g. 3,00,000"
                value={yearlySalary}
                onChange={(e) => setYearlySalary(formatIndianInput(e.target.value))}
                className="w-full px-2.5 py-2 rounded-xl border border-slate-300 text-xs font-bold"
              />
            </div>
          </div>

          <div>
            <label className="block text-[11px] font-bold text-slate-600 mb-1">
              Role / Responsibility
            </label>
            <input
              type="text"
              placeholder="e.g. Orchard Supervisor"
              value={role}
              onChange={(e) => setRole(e.target.value)}
              className="w-full px-2.5 py-2 rounded-xl border border-slate-300 text-xs"
            />
          </div>

          <button
            type="submit"
            className="w-full py-2.5 bg-emerald-700 text-white rounded-xl text-xs font-bold shadow"
          >
            Create Folder & Send Welcome Message
          </button>
        </form>
      )}

      {employees.length === 0 ? (
        <div className="bg-white rounded-2xl p-6 text-center text-xs text-slate-500 border border-slate-200">
          No employee folders found. Tap <strong>+ Onboard Employee</strong> above to add one.
        </div>
      ) : (
        <div className="flex gap-2 overflow-x-auto pb-1">
          {employees.map((emp) => (
            <button
              key={emp.id}
              onClick={() => {
                setSelectedEmpId(emp.id);
                setIsEditingEmpFolder(false);
                resetSalaryForm();
                resetAbsenceForm();
                setConfirmDeleteEmpId(null);
              }}
              className={`px-3.5 py-2 rounded-2xl text-xs font-bold whitespace-nowrap border transition-all ${
                selectedEmp?.id === emp.id
                  ? 'bg-emerald-900 text-white border-emerald-900 shadow'
                  : 'bg-white text-slate-700 border-slate-200'
              }`}
            >
              📁 {emp.name}
            </button>
          ))}
        </div>
      )}

      {selectedEmp && (() => {
        const tenureEnd = addOneYear(selectedEmp.doj);
        const daysLeft = calcDaysBetween(today, tenureEnd);
        const isExpired = daysLeft <= 0;
        const totalPaid = selectedEmp.salaryLogs.reduce((s, l) => s + Number(l.amount || 0), 0);
        const remainingSal = selectedEmp.yearlySalary - totalPaid;
        const totalAbsentDays = selectedEmp.absenceLogs.reduce((s, a) => s + Number(a.days || 0), 0);

        return (
          <div className="space-y-3">
            <div className="bg-white rounded-2xl p-3.5 border border-slate-200 shadow-sm space-y-2.5">
              {isEditingEmpFolder ? (
                <form onSubmit={handleSaveEmployeeFolder} className="space-y-2.5">
                  <div className="flex items-center justify-between">
                    <h3 className="text-xs font-extrabold text-emerald-900 uppercase">
                      Edit Employee Folder
                    </h3>
                    <button
                      type="button"
                      onClick={() => setIsEditingEmpFolder(false)}
                      className="text-xs font-semibold text-slate-500 underline"
                    >
                      Cancel
                    </button>
                  </div>

                  <div className="grid grid-cols-2 gap-2">
                    <div>
                      <label className="block text-[10px] font-bold text-slate-600 mb-1">
                        Full Name *
                      </label>
                      <input
                        type="text"
                        required
                        value={editEmpName}
                        onChange={(e) => setEditEmpName(e.target.value)}
                        className="w-full px-2.5 py-1.5 rounded-xl border border-slate-300 text-xs font-semibold"
                      />
                    </div>
                    <div>
                      <label className="block text-[10px] font-bold text-slate-600 mb-1">
                        Phone Number *
                      </label>
                      <input
                        type="tel"
                        required
                        value={editEmpPhone}
                        onChange={(e) => setEditEmpPhone(e.target.value)}
                        className="w-full px-2.5 py-1.5 rounded-xl border border-slate-300 text-xs font-semibold"
                      />
                    </div>
                  </div>

                  <div className="bg-emerald-50 border border-emerald-200 rounded-xl p-2 space-y-1.5">
                    <div className="flex items-center justify-between">
                      <span className="text-[10px] font-bold text-emerald-900">
                        Same number for WhatsApp?
                      </span>
                      <div className="flex gap-1">
                        <button
                          type="button"
                          onClick={() => setEditEmpSameWa(true)}
                          className={`px-2 py-0.5 rounded text-[10px] font-bold ${
                            editEmpSameWa ? 'bg-emerald-700 text-white' : 'bg-white text-slate-700'
                          }`}
                        >
                          Yes
                        </button>
                        <button
                          type="button"
                          onClick={() => setEditEmpSameWa(false)}
                          className={`px-2 py-0.5 rounded text-[10px] font-bold ${
                            !editEmpSameWa ? 'bg-emerald-700 text-white' : 'bg-white text-slate-700'
                          }`}
                        >
                          No (Alt)
                        </button>
                      </div>
                    </div>
                    {!editEmpSameWa && (
                      <input
                        type="tel"
                        required
                        placeholder="WhatsApp number"
                        value={editEmpWaPhone}
                        onChange={(e) => setEditEmpWaPhone(e.target.value)}
                        className="w-full px-2 py-1 rounded-lg border border-emerald-300 text-xs bg-white"
                      />
                    )}
                  </div>

                  <div className="grid grid-cols-2 gap-2">
                    <div>
                      <label className="block text-[10px] font-bold text-slate-600 mb-1">
                        Date of Joining *
                      </label>
<div className="relative flex items-center">
                  <input
                    type="text"
                    inputMode="numeric"
                    placeholder="dd-mm-yyyy"
                    maxLength={10}
                    value={
                      /^\d{4}-\d{2}-\d{2}$/.test(editEmpDoj || "")
                        ? `${editEmpDoj.slice(8, 10)}-${editEmpDoj.slice(5, 7)}-${editEmpDoj.slice(0, 4)}`
                        : editEmpDoj || ""
                    }
                    onChange={(e) => {
                      const digits = e.target.value.replace(/\D/g, "").slice(0, 8);
                      let masked = digits;
                      if (digits.length > 4) {
                        masked = `${digits.slice(0, 2)}-${digits.slice(2, 4)}-${digits.slice(4)}`;
                      } else if (digits.length > 2) {
                        masked = `${digits.slice(0, 2)}-${digits.slice(2)}`;
                      }
                      const m = /^(\d{2})-(\d{2})-(\d{4})$/.exec(masked);
                      if (m) {
                        setEditEmpDoj(`${m[3]}-${m[2]}-${m[1]}`);
                      } else {
                        setEditEmpDoj(masked);
                      }
                    }}
                    onBlur={(e) => {
                      const m = /^(\d{2})-(\d{2})-(\d{4})$/.exec(e.target.value.trim());
                      if (m) {
                        setEditEmpDoj(`${m[3]}-${m[2]}-${m[1]}`);
                      }
                    }}
                    required
                    className="w-full pr-8 px-2.5 py-1.5 rounded-xl border border-slate-300 text-xs font-semibold"
                  />
                  <input
                    type="date"
                    value={/^\d{4}-\d{2}-\d{2}$/.test(editEmpDoj || "") ? editEmpDoj : ""}
                    onChange={(e) => setEditEmpDoj(e.target.value)}
                    aria-label="Pick Edit Date of Joining"
                    className="absolute right-2 w-5 h-5 opacity-0 cursor-pointer"
                  />
                  <span className="pointer-events-none absolute right-2.5 text-xs text-slate-500">📅</span>
                    </div>
				   </div>
                    <div>
                      <label className="block text-[10px] font-bold text-slate-600 mb-1">
                        Yearly Salary (₹) *
                      </label>
                      <input
                        type="text"
                        inputMode="numeric"
                        required
                        value={editEmpYearlySal}
                        onChange={(e) => setEditEmpYearlySal(formatIndianInput(e.target.value))}
                        className="w-full px-2.5 py-1.5 rounded-xl border border-slate-300 text-xs font-bold"
                      />
                    </div>

                  <div>
                    <label className="block text-[10px] font-bold text-slate-600 mb-1">
                      Role / Responsibility
                    </label>
                    <input
                      type="text"
                      value={editEmpRole}
                      onChange={(e) => setEditEmpRole(e.target.value)}
                      className="w-full px-2.5 py-1.5 rounded-xl border border-slate-300 text-xs"
                    />
                  </div>
				 </div>
                  <button
                    type="submit"
                    className="w-full py-2 bg-emerald-700 text-white rounded-xl text-xs font-bold shadow"
                  >
                    Save Folder Changes
                  </button>
                </form>
              ) : (
                <>
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <h3 className="text-base font-extrabold text-slate-900">{selectedEmp.name}</h3>
                      <p className="text-[11px] text-slate-500">{selectedEmp.role}</p>
                    </div>
                    <div className="flex items-center gap-1.5 shrink-0">
                      <span
                        className={`text-[10px] font-bold px-2.5 py-1 rounded-full ${
                          isExpired
                            ? 'bg-rose-100 text-rose-800'
                            : daysLeft <= 30
                            ? 'bg-amber-100 text-amber-800'
                            : 'bg-emerald-100 text-emerald-800'
                        }`}
                      >
                        {isExpired ? 'Tenure Expired' : `${daysLeft} days left`}
                      </span>
                      <button
                        onClick={() => startEditEmployeeFolder(selectedEmp)}
                        className="p-1.5 bg-slate-100 hover:bg-slate-200 text-slate-700 rounded-lg border border-slate-200"
                        title="Edit Employee Folder"
                      >
                        <svg className="w-3.5 h-3.5" fill="none" stroke="currentColor" strokeWidth={2} viewBox="0 0 24 24">
                          <path strokeLinecap="round" strokeLinejoin="round" d="M15.232 5.232l3.536 3.536m-2.036-5.036a2.5 2.5 0 113.536 3.536L6.5 21.036H3v-3.572L16.732 3.732z" />
                        </svg>
                      </button>
                      {confirmDeleteEmpId === selectedEmp.id ? (
                        <button
                          onClick={() => handleDeleteEmployeeFolder(selectedEmp.id)}
                          className="px-2.5 py-1 bg-rose-600 text-white rounded-lg text-[10px] font-bold shadow"
                        >
                          Confirm Delete
                        </button>
                      ) : (
                        <button
                          onClick={() => setConfirmDeleteEmpId(selectedEmp.id)}
                          className="p-1.5 bg-rose-50 hover:bg-rose-100 text-rose-600 rounded-lg border border-rose-200"
                          title="Delete Employee Folder"
                        >
                          <svg className="w-3.5 h-3.5" fill="none" stroke="currentColor" strokeWidth={2} viewBox="0 0 24 24">
                            <path strokeLinecap="round" strokeLinejoin="round" d="M19 7l-.867 12.142A2 2 0 0116.138 21H7.862a2 2 0 01-1.995-1.858L5 7m5 4v6m4-6v6m1-10V4a1 1 0 00-1-1h-4a1 1 0 00-1 1v3M4 7h16" />
                          </svg>
                        </button>
                      )}
                    </div>
                  </div>

                  <div className="bg-slate-50 rounded-xl p-2.5 text-[11px] space-y-1 border border-slate-100">
                    <div className="flex justify-between">
                      <span className="text-slate-500">Phone / WhatsApp:</span>
                      <span className="font-bold text-slate-800">
                        {selectedEmp.phone}
                        {!selectedEmp.sameWhatsapp && ` (WA: ${selectedEmp.whatsappPhone})`}
                      </span>
                    </div>
                    <div className="flex justify-between">
                      <span className="text-slate-500">1-Year Tenure Window:</span>
                      <span className="font-bold text-slate-800">
                        {formatDateDisplay(selectedEmp.doj)} → {formatDateDisplay(tenureEnd)}
                      </span>
                    </div>
                  </div>
                </>
              )}

              <div className="grid grid-cols-3 gap-2 text-center">
                <div className="bg-emerald-50 rounded-xl p-2 border border-emerald-100">
                  <p className="text-[10px] text-emerald-800 font-semibold">Yearly Salary</p>
                  <p className="text-xs font-extrabold text-slate-900">
                    {formatCurrency(selectedEmp.yearlySalary)}
                  </p>
                </div>
                <div className="bg-sky-50 rounded-xl p-2 border border-sky-100">
                  <p className="text-[10px] text-sky-800 font-semibold">Paid So Far</p>
                  <p className="text-xs font-extrabold text-sky-900">{formatCurrency(totalPaid)}</p>
                </div>
                <div className="bg-amber-50 rounded-xl p-2 border border-amber-100">
                  <p className="text-[10px] text-amber-800 font-semibold">Remaining</p>
                  <p className="text-xs font-extrabold text-amber-900">
                    {formatCurrency(remainingSal)}
                  </p>
                </div>
              </div>

              {(isExpired || daysLeft <= 30) && (
                <div className="bg-amber-50 border border-amber-300 rounded-xl p-2.5 flex items-center justify-between">
                  <span className="text-[11px] font-bold text-amber-900">
                    1-Year Tenure Review Due
                  </span>
                  <button
                    onClick={handleRenewTenure}
                    className="px-3 py-1 bg-amber-600 text-white rounded-lg text-[11px] font-bold"
                  >
                    Renew Next Year
                  </button>
                </div>
              )}
            </div>

            <div className="grid grid-cols-2 gap-2 bg-slate-200/80 p-1 rounded-2xl">
              <button
                onClick={() => { setSubTab('salary'); setConfirmDeleteLogId(null); }}
                className={`py-2 rounded-xl text-xs font-bold ${
                  subTab === 'salary' ? 'bg-white text-emerald-900 shadow' : 'text-slate-600'
                }`}
              >
                Salary Track ({selectedEmp.salaryLogs.length})
              </button>
              <button
                onClick={() => { setSubTab('absence'); setConfirmDeleteLogId(null); }}
                className={`py-2 rounded-xl text-xs font-bold ${
                  subTab === 'absence' ? 'bg-white text-rose-800 shadow' : 'text-slate-600'
                }`}
              >
                Absence Track ({totalAbsentDays}d)
              </button>
            </div>

            {subTab === 'salary' && (
              <div className="space-y-3">
                <form
                  onSubmit={handleSaveSalary}
                  className="bg-white rounded-2xl p-3.5 border border-slate-200 space-y-2.5"
                >
                  <div className="flex items-center justify-between">
                    <h4 className="text-xs font-bold text-slate-800">
                      {editingSalId ? 'Edit Salary Disbursal' : 'Record Salary Disbursal'}
                    </h4>
                    {editingSalId && (
                      <button
                        type="button"
                        onClick={resetSalaryForm}
                        className="text-[11px] font-semibold text-rose-600 underline"
                      >
                        Cancel Edit
                      </button>
                    )}
                  </div>
                  <div className="grid grid-cols-2 gap-2">
                    <div>
                      <label className="block text-[10px] font-bold text-slate-500 mb-1">Date</label>
                      <input
                        type="date"
                        max={today}
                        value={salDate}
                        onChange={(e) => setSalDate(e.target.value)}
                        className="w-full px-2.5 py-2 rounded-xl border border-slate-300 text-xs font-semibold"
                      />
                    </div>
                    <div>
                      <label className="block text-[10px] font-bold text-slate-500 mb-1">
                        Amount Given (₹) *
                      </label>
                      <input
                        type="text"
                        inputMode="numeric"
                        required
                        placeholder="e.g. 30,000"
                        value={salAmount}
                        onChange={(e) => setSalAmount(formatIndianInput(e.target.value))}
                        className="w-full px-2.5 py-2 rounded-xl border border-slate-300 text-xs font-bold"
                      />
                    </div>
                  </div>
                  <div>
                    <label className="block text-[10px] font-bold text-slate-500 mb-1">Reason</label>
                    <input
                      type="text"
                      placeholder="e.g. Monthly salary / Festival advance"
                      value={salReason}
                      onChange={(e) => setSalReason(e.target.value)}
                      className="w-full px-2.5 py-2 rounded-xl border border-slate-300 text-xs"
                    />
                  </div>
                  <button
                    type="submit"
                    className="w-full py-2.5 bg-emerald-700 text-white rounded-xl text-xs font-bold"
                  >
                    {editingSalId ? 'Update Salary Entry' : 'Save Salary Entry & Notify Mobile'}
                  </button>
                </form>

                <div className="bg-white rounded-2xl p-3 border border-slate-200 space-y-2">
                  <div className="flex justify-between items-center">
                    <span className="text-xs font-bold text-slate-700">Salary Disbursal Log</span>
                    <div className="flex gap-1.5">
                      <button
                        onClick={() =>
                          downloadCSV(
                            `NSR_Farms_${selectedEmp.name}_Salary_Log.csv`,
                            ['Date', 'Amount Given', 'Reason'],
                            selectedEmp.salaryLogs.map((l) => [l.date, l.amount, l.reason])
                          )
                        }
                        className="px-2 py-1 bg-slate-100 rounded text-[10px] font-bold"
                      >
                        CSV
                      </button>
                      <button
                        onClick={() => {
                          const payload = {
                            filename: `NSR_Farms_${selectedEmp.name}_Salary_Log.pdf`,
                            title: `Salary Log - ${selectedEmp.name}`,
                            subtitle: `Tenure: ${formatDateDisplay(selectedEmp.doj)} to ${formatDateDisplay(
                              tenureEnd
                            )}`,
                            summary: `Yearly Salary: ${formatPdfCurrency(
                              selectedEmp.yearlySalary
                            )} | Paid: ${formatPdfCurrency(totalPaid)} | Remaining: ${formatPdfCurrency(
                              remainingSal
                            )}`,
                            columns: ['Date', 'Amount Given', 'Reason'],
                            rows: selectedEmp.salaryLogs.map((l) => [
                              formatDateDisplay(l.date),
                              formatPdfCurrency(l.amount),
                              l.reason,
                            ]),
                          };
                          downloadPDFReportFile(payload);
                          onOpenPdf(payload);
                        }}
                        className="px-2 py-1 bg-emerald-50 text-emerald-800 rounded text-[10px] font-bold"
                      >
                        PDF
                      </button>
                    </div>
                  </div>

                  {selectedEmp.salaryLogs.length === 0 ? (
                    <p className="text-[11px] text-slate-400 text-center py-2">No salary entries logged yet.</p>
                  ) : (
                    selectedEmp.salaryLogs.map((l) => (
                      <div
                        key={l.id}
                        className={`p-2.5 rounded-xl border flex justify-between items-center text-xs gap-2 ${
                          editingSalId === l.id
                            ? 'bg-emerald-50/70 border-emerald-400 ring-1 ring-emerald-300'
                            : 'bg-slate-50 border-slate-100'
                        }`}
                      >
                        <div>
                          <p className="font-bold text-slate-800">{formatDateDisplay(l.date)}</p>
                          <p className="text-[11px] text-slate-500">{l.reason}</p>
                        </div>
                        <div className="flex items-center gap-1.5 shrink-0">
                          <span className="font-extrabold text-emerald-800">
                            {formatCurrency(l.amount)}
                          </span>
                          <button
                            onClick={() => handleEditSalaryLog(l)}
                            className="p-1 rounded bg-white hover:bg-slate-200 text-slate-700 border border-slate-200"
                            title="Edit Salary Entry"
                          >
                            <svg className="w-3.5 h-3.5" fill="none" stroke="currentColor" strokeWidth={2} viewBox="0 0 24 24">
                              <path strokeLinecap="round" strokeLinejoin="round" d="M15.232 5.232l3.536 3.536m-2.036-5.036a2.5 2.5 0 113.536 3.536L6.5 21.036H3v-3.572L16.732 3.732z" />
                            </svg>
                          </button>
                          {confirmDeleteLogId === l.id ? (
                            <button
                              onClick={() => handleDeleteSalaryLog(l.id)}
                              className="px-2 py-0.5 rounded bg-rose-600 text-white text-[10px] font-bold"
                            >
                              Confirm
                            </button>
                          ) : (
                            <button
                              onClick={() => setConfirmDeleteLogId(l.id)}
                              className="p-1 rounded bg-rose-50 text-rose-600"
                              title="Delete Salary Entry"
                            >
                              <svg className="w-3.5 h-3.5" fill="none" stroke="currentColor" strokeWidth={2} viewBox="0 0 24 24">
                                <path strokeLinecap="round" strokeLinejoin="round" d="M19 7l-.867 12.142A2 2 0 0116.138 21H7.862a2 2 0 01-1.995-1.858L5 7m5 4v6m4-6v6m1-10V4a1 1 0 00-1-1h-4a1 1 0 00-1 1v3M4 7h16" />
                              </svg>
                            </button>
                          )}
                        </div>
                      </div>
                    ))
                  )}
                </div>
              </div>
            )}

            {subTab === 'absence' && (
              <div className="space-y-3">
                <form
                  onSubmit={handleSaveAbsence}
                  className="bg-white rounded-2xl p-3.5 border border-slate-200 space-y-2.5"
                >
                  <div className="flex items-center justify-between">
                    <h4 className="text-xs font-bold text-slate-800">
                      {editingAbsId ? 'Edit Absence Entry' : 'Log Employee Absence'}
                    </h4>
                    <div className="flex items-center gap-2">
                      {editingAbsId && (
                        <button
                          type="button"
                          onClick={resetAbsenceForm}
                          className="text-[11px] font-semibold text-rose-600 underline"
                        >
                          Cancel Edit
                        </button>
                      )}
                      <span className="text-[11px] font-extrabold px-2.5 py-0.5 rounded-full bg-rose-100 text-rose-800">
                        Absent: {computedAbsentDays} day{computedAbsentDays === 1 ? '' : 's'}
                      </span>
                    </div>
                  </div>

                  <div className="grid grid-cols-2 gap-2">
                    <div>
                      <label className="block text-[10px] font-bold text-slate-500 mb-1">
                        First Absent Date *
                      </label>
                      <div className="relative flex items-center">
                  <input
                    type="text"
                    inputMode="numeric"
                    placeholder="dd-mm-yyyy"
                    maxLength={10}
                    value={
                      /^\d{4}-\d{2}-\d{2}$/.test(firstAbsentDate || "")
                        ? `${firstAbsentDate.slice(8, 10)}-${firstAbsentDate.slice(5, 7)}-${firstAbsentDate.slice(0, 4)}`
                        : firstAbsentDate || ""
                    }
                    onChange={(e) => {
                      const digits = e.target.value.replace(/\D/g, "").slice(0, 8);
                      let masked = digits;
                      if (digits.length > 4) {
                        masked = `${digits.slice(0, 2)}-${digits.slice(2, 4)}-${digits.slice(4)}`;
                      } else if (digits.length > 2) {
                        masked = `${digits.slice(0, 2)}-${digits.slice(2)}`;
                      }
                      const m = /^(\d{2})-(\d{2})-(\d{4})$/.exec(masked);
                      if (m) {
                        setFirstAbsentDate(`${m[3]}-${m[2]}-${m[1]}`);
                      } else {
                        setFirstAbsentDate(masked);
                      }
                    }}
                    onBlur={(e) => {
                      const m = /^(\d{2})-(\d{2})-(\d{4})$/.exec(e.target.value.trim());
                      if (m) {
                        setFirstAbsentDate(`${m[3]}-${m[2]}-${m[1]}`);
                      }
                    }}
                    className="w-full pr-8 px-2.5 py-2 rounded-xl border border-slate-300 text-xs font-semibold"
                  />
                  <input
                    type="date"
                    value={/^\d{4}-\d{2}-\d{2}$/.test(firstAbsentDate || "") ? firstAbsentDate : ""}
                    onChange={(e) => setFirstAbsentDate(e.target.value)}
                    aria-label="Pick First Absent Date"
                    className="absolute right-2 w-5 h-5 opacity-0 cursor-pointer"
                  />
                  <span className="pointer-events-none absolute right-2.5 text-xs text-slate-500">📅</span>
                </div>
                    </div>
                    <div>
                      <label className="block text-[10px] font-bold text-slate-500 mb-1">
                        Returned to Work Date *
                      </label>
<div className="relative flex items-center">
                  <input
                    type="text"
                    inputMode="numeric"
                    placeholder="dd-mm-yyyy"
                    maxLength={10}
                    value={
                      /^\d{4}-\d{2}-\d{2}$/.test(returnDate || "")
                        ? `${returnDate.slice(8, 10)}-${returnDate.slice(5, 7)}-${returnDate.slice(0, 4)}`
                        : returnDate || ""
                    }
                    onChange={(e) => {
                      const digits = e.target.value.replace(/\D/g, "").slice(0, 8);
                      let masked = digits;
                      if (digits.length > 4) {
                        masked = `${digits.slice(0, 2)}-${digits.slice(2, 4)}-${digits.slice(4)}`;
                      } else if (digits.length > 2) {
                        masked = `${digits.slice(0, 2)}-${digits.slice(2)}`;
                      }
                      const m = /^(\d{2})-(\d{2})-(\d{4})$/.exec(masked);
                      if (m) {
                        const iso = `${m[3]}-${m[2]}-${m[1]}`;
                        if (!firstAbsentDate || !/^\d{4}-\d{2}-\d{2}$/.test(firstAbsentDate) || iso >= firstAbsentDate) {
                          setReturnDate(iso);
                        }
                      } else {
                        setReturnDate(masked);
                      }
                    }}
                    onBlur={(e) => {
                      const m = /^(\d{2})-(\d{2})-(\d{4})$/.exec(e.target.value.trim());
                      if (m) {
                        const iso = `${m[3]}-${m[2]}-${m[1]}`;
                        if (!firstAbsentDate || !/^\d{4}-\d{2}-\d{2}$/.test(firstAbsentDate) || iso >= firstAbsentDate) {
                          setReturnDate(iso);
                        }
                      }
                    }}
                    className="w-full pr-8 px-2.5 py-2 rounded-xl border border-slate-300 text-xs font-semibold"
                  />
                  <input
                    type="date"
                    min={/^\d{4}-\d{2}-\d{2}$/.test(firstAbsentDate || "") ? firstAbsentDate : undefined}
                    value={/^\d{4}-\d{2}-\d{2}$/.test(returnDate || "") ? returnDate : ""}
                    onChange={(e) => setReturnDate(e.target.value)}
                    aria-label="Pick Returned to Work Date"
                    className="absolute right-2 w-5 h-5 opacity-0 cursor-pointer"
                  />
                  <span className="pointer-events-none absolute right-2.5 text-xs text-slate-500">📅</span>
                </div>                    </div>
                  </div>
                  <p className="text-[10px] text-slate-500">
                    Counts calendar days absent before return date (e.g., 18 Nov to 28 Nov = 10 days).
                  </p>

                  <div>
                    <label className="block text-[10px] font-bold text-slate-500 mb-1">
                      Reason for Absence *
                    </label>
                    <input
                      type="text"
                      required
                      placeholder="e.g. Medical leave / Village function"
                      value={absReason}
                      onChange={(e) => setAbsReason(e.target.value)}
                      className="w-full px-2.5 py-2 rounded-xl border border-slate-300 text-xs"
                    />
                  </div>

                  <button
                    type="submit"
                    className="w-full py-2.5 bg-rose-700 text-white rounded-xl text-xs font-bold"
                  >
                    {editingAbsId ? 'Update Absence Entry' : 'Save Absence & Send SMS/WhatsApp'}
                  </button>
                </form>

                <div className="bg-white rounded-2xl p-3 border border-slate-200 space-y-2">
                  <div className="flex justify-between items-center">
                    <span className="text-xs font-bold text-slate-700">
                      Absence History ({totalAbsentDays} total days)
                    </span>
                    <div className="flex gap-1.5">
                      <button
                        onClick={() =>
                          downloadCSV(
                            `NSR_Farms_${selectedEmp.name}_Absence_Log.csv`,
                            ['First Absent Date', 'Returned Date', 'Absent Days', 'Reason'],
                            selectedEmp.absenceLogs.map((a) => [
                              a.firstAbsentDate,
                              a.returnDate,
                              a.days,
                              a.reason,
                            ])
                          )
                        }
                        className="px-2 py-1 bg-slate-100 rounded text-[10px] font-bold"
                      >
                        CSV
                      </button>
                      <button
                        onClick={() => {
                          const payload = {
                            filename: `NSR_Farms_${selectedEmp.name}_Absence_Log.pdf`,
                            title: `Absence Log - ${selectedEmp.name}`,
                            subtitle: `Total Absent Days in Tenure: ${totalAbsentDays}`,
                            columns: ['First Absent', 'Returned Date', 'Days', 'Reason'],
                            rows: selectedEmp.absenceLogs.map((a) => [
                              formatDateDisplay(a.firstAbsentDate),
                              formatDateDisplay(a.returnDate),
                              `${a.days}d`,
                              a.reason,
                            ]),
                          };
                          downloadPDFReportFile(payload);
                          onOpenPdf(payload);
                        }}
                        className="px-2 py-1 bg-rose-50 text-rose-800 rounded text-[10px] font-bold"
                      >
                        PDF
                      </button>
                    </div>
                  </div>

                  {selectedEmp.absenceLogs.length === 0 ? (
                    <p className="text-[11px] text-slate-400 text-center py-2">No absence entries logged yet.</p>
                  ) : (
                    selectedEmp.absenceLogs.map((a) => (
                      <div
                        key={a.id}
                        className={`p-2.5 rounded-xl border flex justify-between items-center text-xs gap-2 ${
                          editingAbsId === a.id
                            ? 'bg-rose-100/70 border-rose-400 ring-1 ring-rose-300'
                            : 'bg-rose-50/60 border-rose-100'
                        }`}
                      >
                        <div>
                          <p className="font-bold text-slate-800">
                            {formatDateDisplay(a.firstAbsentDate)} → {formatDateDisplay(a.returnDate)}
                          </p>
                          <p className="text-[11px] text-slate-600">{a.reason}</p>
                        </div>
                        <div className="flex items-center gap-1.5 shrink-0">
                          <span className="px-2.5 py-1 rounded-full bg-rose-100 text-rose-800 font-extrabold text-[11px]">
                            {a.days} day{a.days === 1 ? '' : 's'}
                          </span>
                          <button
                            onClick={() => handleEditAbsenceLog(a)}
                            className="p-1 rounded bg-white hover:bg-slate-200 text-slate-700 border border-slate-200"
                            title="Edit Absence Entry"
                          >
                            <svg className="w-3.5 h-3.5" fill="none" stroke="currentColor" strokeWidth={2} viewBox="0 0 24 24">
                              <path strokeLinecap="round" strokeLinejoin="round" d="M15.232 5.232l3.536 3.536m-2.036-5.036a2.5 2.5 0 113.536 3.536L6.5 21.036H3v-3.572L16.732 3.732z" />
                            </svg>
                          </button>
                          {confirmDeleteLogId === a.id ? (
                            <button
                              onClick={() => handleDeleteAbsenceLog(a.id)}
                              className="px-2 py-0.5 rounded bg-rose-600 text-white text-[10px] font-bold"
                            >
                              Confirm
                            </button>
                          ) : (
                            <button
                              onClick={() => setConfirmDeleteLogId(a.id)}
                              className="p-1 rounded bg-rose-100 text-rose-700"
                              title="Delete Absence Entry"
                            >
                              <svg className="w-3.5 h-3.5" fill="none" stroke="currentColor" strokeWidth={2} viewBox="0 0 24 24">
                                <path strokeLinecap="round" strokeLinejoin="round" d="M19 7l-.867 12.142A2 2 0 0116.138 21H7.862a2 2 0 01-1.995-1.858L5 7m5 4v6m4-6v6m1-10V4a1 1 0 00-1-1h-4a1 1 0 00-1 1v3M4 7h16" />
                              </svg>
                            </button>
                          )}
                        </div>
                      </div>
                    ))
                  )}
                </div>
              </div>
            )}
          </div>
        );
      })()}
    </div>
  );
}

// ============================================================================
// 6. CONTRACTS / LEASES MODULE
// ============================================================================
function ContractsView({
  today,
  contracts,
  setContracts,
  onDeleteContract,
  fields,
  onOpenLightbox,
  onTriggerMessage,
  onOpenPdf,
}) {
  const [selectedId, setSelectedId] = useState(contracts[0]?.id || null);
  const [showNewForm, setShowNewForm] = useState(false);
  const [confirmDeleteContractId, setConfirmDeleteContractId] = useState(null);
  const [confirmDeleteInstId, setConfirmDeleteInstId] = useState(null);

  const [title, setTitle] = useState('');
  const [field, setField] = useState(fields[1] || 'Coconut Field');
  const [village, setVillage] = useState('');
  const [assetCount, setAssetCount] = useState('');
  const [lesseeName, setLesseeName] = useState('');
  const [lesseeVillage, setLesseeVillage] = useState('');
  const [lesseePhone, setLesseePhone] = useState('');
  const [signedDate, setSignedDate] = useState(today);
  const [startDate, setStartDate] = useState(today);
  const [endDate, setEndDate] = useState('');
  const [harvestCutoffDate, setHarvestCutoffDate] = useState('');
  const [termsNotes, setTermsNotes] = useState('');
  const [frontImage, setFrontImage] = useState('');
  const [backImage, setBackImage] = useState('');
  const [newInstallments, setNewInstallments] = useState([
    {
      id: 'ni-1',
      yearLabel: 'Year 1',
      installmentLabel: '1st Installment',
      dueDate: today,
      amount: '',
      status: 'Pending',
      paidDate: '',
      remarks: '',
    },
  ]);

  const activeContract = contracts.find((c) => c.id === selectedId) || contracts[0] || null;

  const handleFile = (e, setter) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => setter(reader.result);
    reader.readAsDataURL(file);
  };

  const handleCreateContract = (e) => {
    e.preventDefault();
    if (!title.trim() || !lesseeName.trim()) return;
    const created = {
      id: `con-${Date.now()}`,
      title: title.trim(),
      field,
      village: village.trim(),
      assetCount: assetCount.trim(),
      ownerName: 'Neerukonda Midhun Ram Prasad',
      lesseeName: lesseeName.trim(),
      lesseeVillage: lesseeVillage.trim(),
      lesseePhone: lesseePhone.trim(),
      signedDate,
      startDate,
      endDate,
      harvestCutoffDate: harvestCutoffDate || endDate,
      termsNotes: termsNotes.trim(),
      installments: newInstallments
        .filter((i) => parseIndianNumber(i.amount) > 0)
        .map((i, idx) => ({
          ...i,
          id: `inst-${Date.now()}-${idx}`,
          amount: parseIndianNumber(i.amount),
        })),
      frontImage,
      backImage,
    };
    setContracts((prev) => [created, ...prev]);
    setSelectedId(created.id);
    setShowNewForm(false);
    setTitle('');
    setVillage('');
    setAssetCount('');
    setLesseeName('');
    setLesseeVillage('');
    setLesseePhone('');
    setTermsNotes('');
    setFrontImage('');
    setBackImage('');
  };

  const handleDeleteContract = (contractId) => {
    const remaining = contracts.filter((c) => c.id !== contractId);
    setContracts(remaining);
	onDeleteContract?.(contractId);
    setSelectedId(remaining[0]?.id || null);
    setConfirmDeleteContractId(null);
  };

  const handleDeleteInstallment = (contractId, instId) => {
    setContracts((prev) =>
      prev.map((c) =>
        c.id === contractId
          ? { ...c, installments: c.installments.filter((i) => i.id !== instId) }
          : c
      )
    );
    setConfirmDeleteInstId(null);
  };

  const toggleInstallmentPaid = (contractId, instId) => {
    setContracts((prev) =>
      prev.map((c) => {
        if (c.id !== contractId) return c;
        return {
          ...c,
          installments: c.installments.map((inst) => {
            if (inst.id !== instId) return inst;
            const nextStatus = inst.status === 'Paid' ? 'Pending' : 'Paid';
            return {
              ...inst,
              status: nextStatus,
              paidDate: nextStatus === 'Paid' ? today : '',
              remarks:
                nextStatus === 'Paid'
                  ? `Received on ${formatDateDisplay(today)}`
                  : 'Marked pending',
            };
          }),
        };
      })
    );
  };

  return (
    <div className="space-y-3.5">
      <div className="flex items-center justify-between">
        <h2 className="text-sm font-bold text-slate-900">
          Orchard & Land Leases ({contracts.length})
        </h2>
        <button
          onClick={() => setShowNewForm(!showNewForm)}
          className="px-3 py-1.5 bg-emerald-800 text-white rounded-xl text-xs font-bold shadow"
        >
          {showNewForm ? 'Close Form' : '+ New Lease'}
        </button>
      </div>

      {showNewForm && (
        <form
          onSubmit={handleCreateContract}
          className="bg-white rounded-2xl p-3.5 border border-emerald-200 shadow-sm space-y-2.5"
        >
          <h3 className="text-xs font-extrabold text-emerald-900 uppercase">
            Create Orchard / Farm Lease Contract
          </h3>
          <div>
            <label className="block text-[11px] font-bold text-slate-600 mb-1">
              Contract Title *
            </label>
            <input
              type="text"
              required
              placeholder="e.g. Nalladipuram Coconut Orchard Lease"
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              className="w-full px-2.5 py-2 rounded-xl border border-slate-300 text-xs"
            />
          </div>

          <div className="grid grid-cols-2 gap-2">
            <div>
              <label className="block text-[11px] font-bold text-slate-600 mb-1">Field</label>
              <select
                value={field}
                onChange={(e) => setField(e.target.value)}
                className="w-full px-2.5 py-2 rounded-xl border border-slate-300 text-xs bg-white"
              >
                {fields.map((f) => (
                  <option key={f} value={f}>
                    {f}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-[11px] font-bold text-slate-600 mb-1">
                Trees / Acreage
              </label>
              <input
                type="text"
                placeholder="e.g. ~650 Coconut Trees"
                value={assetCount}
                onChange={(e) => setAssetCount(e.target.value)}
                className="w-full px-2.5 py-2 rounded-xl border border-slate-300 text-xs"
              />
            </div>
          </div>

          <div className="grid grid-cols-2 gap-2">
            <div>
              <label className="block text-[11px] font-bold text-slate-600 mb-1">
                Lessee / Trader Name *
              </label>
              <input
                type="text"
                required
                placeholder="e.g. Dosala Siva Gangadhar"
                value={lesseeName}
                onChange={(e) => setLesseeName(e.target.value)}
                className="w-full px-2.5 py-2 rounded-xl border border-slate-300 text-xs"
              />
            </div>
            <div>
              <label className="block text-[11px] font-bold text-slate-600 mb-1">
                Lessee Mobile *
              </label>
              <input
                type="tel"
                required
                placeholder="e.g. 9577256999"
                value={lesseePhone}
                onChange={(e) => setLesseePhone(e.target.value)}
                className="w-full px-2.5 py-2 rounded-xl border border-slate-300 text-xs"
              />
            </div>
          </div>

          <div className="grid grid-cols-2 gap-2">
            <div>
              <label className="block text-[11px] font-bold text-slate-600 mb-1">
                Orchard Village
              </label>
              <input
                type="text"
                placeholder="e.g. Nalladipuram"
                value={village}
                onChange={(e) => setVillage(e.target.value)}
                className="w-full px-2.5 py-2 rounded-xl border border-slate-300 text-xs"
              />
            </div>
            <div>
              <label className="block text-[11px] font-bold text-slate-600 mb-1">
                Trader Village
              </label>
              <input
                type="text"
                placeholder="e.g. Khandavalli"
                value={lesseeVillage}
                onChange={(e) => setLesseeVillage(e.target.value)}
                className="w-full px-2.5 py-2 rounded-xl border border-slate-300 text-xs"
              />
            </div>
          </div>

<div className="grid grid-cols-3 gap-1.5">
                <div>
                  <label className="block text-[10px] font-bold text-slate-600 mb-1">Start Date</label>
                  <div className="relative flex items-center">
                    <input
                      type="text"
                      inputMode="numeric"
                      placeholder="dd-mm-yyyy"
                      maxLength={10}
                      value={
                        /^\d{4}-\d{2}-\d{2}$/.test(startDate || "")
                          ? `${startDate.slice(8, 10)}-${startDate.slice(5, 7)}-${startDate.slice(0, 4)}`
                          : startDate || ""
                      }
                      onChange={(e) => {
                        const digits = e.target.value.replace(/\D/g, "").slice(0, 8);
                        let masked = digits;
                        if (digits.length > 4) {
                          masked = `${digits.slice(0, 2)}-${digits.slice(2, 4)}-${digits.slice(4)}`;
                        } else if (digits.length > 2) {
                          masked = `${digits.slice(0, 2)}-${digits.slice(2)}`;
                        }
                        const m = /^(\d{2})-(\d{2})-(\d{4})$/.exec(masked);
                        if (m) {
                          setStartDate(`${m[3]}-${m[2]}-${m[1]}`);
                        } else {
                          setStartDate(masked);
                        }
                      }}
                      onBlur={(e) => {
                        const m = /^(\d{2})-(\d{2})-(\d{4})$/.exec(e.target.value.trim());
                        if (m) {
                          setStartDate(`${m[3]}-${m[2]}-${m[1]}`);
                        }
                      }}
                      className="w-full pr-6 px-2 py-1.5 rounded-xl border border-slate-300 text-[11px]"
                    />
                    <input
                      type="date"
                      value={/^\d{4}-\d{2}-\d{2}$/.test(startDate || "") ? startDate : ""}
                      onChange={(e) => setStartDate(e.target.value)}
                      aria-label="Pick Start Date"
                      className="absolute right-1.5 w-4 h-4 opacity-0 cursor-pointer"
                    />
                    <span className="pointer-events-none absolute right-2 text-[10px] text-slate-500">📅</span>
                  </div>
                </div>
                <div>
                  <label className="block text-[10px] font-bold text-slate-600 mb-1">End Date</label>
                  <div className="relative flex items-center">
                    <input
                      type="text"
                      inputMode="numeric"
                      placeholder="dd-mm-yyyy"
                      maxLength={10}
                      value={
                        /^\d{4}-\d{2}-\d{2}$/.test(endDate || "")
                          ? `${endDate.slice(8, 10)}-${endDate.slice(5, 7)}-${endDate.slice(0, 4)}`
                          : endDate || ""
                      }
                      onChange={(e) => {
                        const digits = e.target.value.replace(/\D/g, "").slice(0, 8);
                        let masked = digits;
                        if (digits.length > 4) {
                          masked = `${digits.slice(0, 2)}-${digits.slice(2, 4)}-${digits.slice(4)}`;
                        } else if (digits.length > 2) {
                          masked = `${digits.slice(0, 2)}-${digits.slice(2)}`;
                        }
                        const m = /^(\d{2})-(\d{2})-(\d{4})$/.exec(masked);
                        if (m) {
                          setEndDate(`${m[3]}-${m[2]}-${m[1]}`);
                        } else {
                          setEndDate(masked);
                        }
                      }}
                      onBlur={(e) => {
                        const m = /^(\d{2})-(\d{2})-(\d{4})$/.exec(e.target.value.trim());
                        if (m) {
                          setEndDate(`${m[3]}-${m[2]}-${m[1]}`);
                        }
                      }}
                      className="w-full pr-6 px-2 py-1.5 rounded-xl border border-slate-300 text-[11px]"
                    />
                    <input
                      type="date"
                      value={/^\d{4}-\d{2}-\d{2}$/.test(endDate || "") ? endDate : ""}
                      onChange={(e) => setEndDate(e.target.value)}
                      aria-label="Pick End Date"
                      className="absolute right-1.5 w-4 h-4 opacity-0 cursor-pointer"
                    />
                    <span className="pointer-events-none absolute right-2 text-[10px] text-slate-500">📅</span>
                  </div>
                </div>
                <div>
                  <label className="block text-[10px] font-bold text-rose-700 mb-1">
                    Harvest Cutoff
                  </label>
                  <div className="relative flex items-center">
                    <input
                      type="text"
                      inputMode="numeric"
                      placeholder="dd-mm-yyyy"
                      maxLength={10}
                      value={
                        /^\d{4}-\d{2}-\d{2}$/.test(harvestCutoffDate || "")
                          ? `${harvestCutoffDate.slice(8, 10)}-${harvestCutoffDate.slice(5, 7)}-${harvestCutoffDate.slice(0, 4)}`
                          : harvestCutoffDate || ""
                      }
                      onChange={(e) => {
                        const digits = e.target.value.replace(/\D/g, "").slice(0, 8);
                        let masked = digits;
                        if (digits.length > 4) {
                          masked = `${digits.slice(0, 2)}-${digits.slice(2, 4)}-${digits.slice(4)}`;
                        } else if (digits.length > 2) {
                          masked = `${digits.slice(0, 2)}-${digits.slice(2)}`;
                        }
                        const m = /^(\d{2})-(\d{2})-(\d{4})$/.exec(masked);
                        if (m) {
                          setHarvestCutoffDate(`${m[3]}-${m[2]}-${m[1]}`);
                        } else {
                          setHarvestCutoffDate(masked);
                        }
                      }}
                      onBlur={(e) => {
                        const m = /^(\d{2})-(\d{2})-(\d{4})$/.exec(e.target.value.trim());
                        if (m) {
                          setHarvestCutoffDate(`${m[3]}-${m[2]}-${m[1]}`);
                        }
                      }}
                      className="w-full pr-6 px-2 py-1.5 rounded-xl border border-rose-300 text-[11px]"
                    />
                    <input
                      type="date"
                      value={/^\d{4}-\d{2}-\d{2}$/.test(harvestCutoffDate || "") ? harvestCutoffDate : ""}
                      onChange={(e) => setHarvestCutoffDate(e.target.value)}
                      aria-label="Pick Harvest Cutoff Date"
                      className="absolute right-1.5 w-4 h-4 opacity-0 cursor-pointer"
                    />
                    <span className="pointer-events-none absolute right-2 text-[10px] text-slate-500">📅</span>
                  </div>
                </div>
              </div>
          <div className="bg-slate-50 p-2.5 rounded-xl border border-slate-200 space-y-2">
            <div className="flex justify-between items-center">
              <span className="text-[11px] font-bold text-slate-700">Installment Schedule</span>
              <button
                type="button"
                onClick={() =>
                  setNewInstallments((prev) => [
                    ...prev,
                    {
                      id: `ni-${Date.now()}`,
                      yearLabel: `Year ${prev.length + 1}`,
                      installmentLabel: `Installment #${prev.length + 1}`,
                      dueDate: today,
                      amount: '',
                      status: 'Pending',
                      paidDate: '',
                      remarks: '',
                    },
                  ])
                }
                className="text-[11px] font-bold text-emerald-700"
              >
                + Add Installment
              </button>
            </div>
            {newInstallments.map((inst, idx) => (
              <div key={inst.id} className="grid grid-cols-3 gap-1.5">
                <input
                  type="text"
                  placeholder="Label"
                  value={inst.installmentLabel}
                  onChange={(e) =>
                    setNewInstallments((prev) =>
                      prev.map((item, i) =>
                        i === idx ? { ...item, installmentLabel: e.target.value } : item
                      )
                    )
                  }
                  className="px-2 py-1.5 rounded-lg border text-[11px] bg-white"
                />
                <input
                  type="date"
                  value={inst.dueDate}
                  onChange={(e) =>
                    setNewInstallments((prev) =>
                      prev.map((item, i) => (i === idx ? { ...item, dueDate: e.target.value } : item))
                    )
                  }
                  className="px-2 py-1.5 rounded-lg border text-[11px] bg-white"
                />
                <input
                  type="text"
                  inputMode="numeric"
                  placeholder="e.g. 3,00,000"
                  value={inst.amount}
                  onChange={(e) =>
                    setNewInstallments((prev) =>
                      prev.map((item, i) =>
                        i === idx ? { ...item, amount: formatIndianInput(e.target.value) } : item
                      )
                    )
                  }
                  className="px-2 py-1.5 rounded-lg border text-[11px] font-bold bg-white"
                />
              </div>
            ))}
          </div>

          <div className="grid grid-cols-2 gap-2">
            <div>
              <label className="block text-[10px] font-bold text-slate-600 mb-1">
                Agreement Front Photo
              </label>
              <input
                type="file"
                accept="image/*"
                onChange={(e) => handleFile(e, setFrontImage)}
                className="w-full text-[10px]"
              />
            </div>
            <div>
              <label className="block text-[10px] font-bold text-slate-600 mb-1">
                Back Endorsement Photo
              </label>
              <input
                type="file"
                accept="image/*"
                onChange={(e) => handleFile(e, setBackImage)}
                className="w-full text-[10px]"
              />
            </div>
          </div>

          <div>
            <label className="block text-[11px] font-bold text-slate-600 mb-1">
              Special Conditions & Endorsement Notes
            </label>
            <textarea
              rows={2}
              placeholder="e.g. No coconut plucking permitted 1 month prior to lease expiry..."
              value={termsNotes}
              onChange={(e) => setTermsNotes(e.target.value)}
              className="w-full px-2.5 py-2 rounded-xl border border-slate-300 text-xs"
            />
          </div>

          <button
            type="submit"
            className="w-full py-2.5 bg-emerald-700 text-white rounded-xl text-xs font-bold shadow"
          >
            Save Lease Contract
          </button>
        </form>
      )}

      {contracts.length === 0 ? (
        <div className="bg-white rounded-2xl p-6 text-center text-xs text-slate-500 border border-slate-200">
          No lease contracts found. Tap <strong>+ New Lease</strong> above to create one.
        </div>
      ) : (
        <div className="flex gap-2 overflow-x-auto pb-1">
          {contracts.map((c) => (
            <button
              key={c.id}
              onClick={() => {
                setSelectedId(c.id);
                setConfirmDeleteContractId(null);
              }}
              className={`px-3 py-2 rounded-2xl text-xs font-bold whitespace-nowrap border ${
                activeContract?.id === c.id
                  ? 'bg-teal-900 text-white border-teal-900 shadow'
                  : 'bg-white text-slate-700 border-slate-200'
              }`}
            >
              📜 {c.title}
            </button>
          ))}
        </div>
      )}

      {activeContract && (() => {
        const totalValue = activeContract.installments.reduce(
          (s, i) => s + Number(i.amount || 0),
          0
        );
        const totalReceived = activeContract.installments
          .filter((i) => i.status === 'Paid')
          .reduce((s, i) => s + Number(i.amount || 0), 0);
        const totalBalance = totalValue - totalReceived;

        return (
          <div className="space-y-3">
            <div className="bg-white rounded-2xl p-3.5 border border-slate-200 shadow-sm space-y-2.5">
              <div className="flex items-start justify-between gap-2">
                <div>
                  <span className="text-[10px] font-bold uppercase tracking-wider px-2 py-0.5 rounded bg-teal-50 text-teal-800 border border-teal-200">
                    {activeContract.field} • {activeContract.assetCount}
                  </span>
                  <h3 className="text-sm font-extrabold text-slate-900 mt-1">
                    {activeContract.title}
                  </h3>
                  <p className="text-[11px] text-slate-500">
                    Village: {activeContract.village} • Signed:{' '}
                    {formatDateDisplay(activeContract.signedDate)}
                  </p>
                </div>
                <div className="flex items-center gap-1.5 shrink-0">
                  <button
                    onClick={() => {
                      const payload = {
                        filename: `NSR_Farms_Lease_Statement.pdf`,
                        title: activeContract.title,
                        subtitle: `Lessee: ${activeContract.lesseeName} (${activeContract.lesseeVillage}) | Ph: ${activeContract.lesseePhone}`,
                        summary: `Total Value: ${formatPdfCurrency(totalValue)} | Received: ${formatPdfCurrency(
                          totalReceived
                        )} | Balance: ${formatPdfCurrency(totalBalance)}`,
                        columns: ['Year', 'Installment', 'Due Date', 'Amount', 'Status', 'Remarks'],
                        rows: activeContract.installments.map((i) => [
                          i.yearLabel,
                          i.installmentLabel,
                          formatDateDisplay(i.dueDate),
                          formatPdfCurrency(i.amount),
                          i.status,
                          i.remarks || '-',
                        ]),
                      };
                      downloadPDFReportFile(payload);
                      onOpenPdf(payload);
                    }}
                    className="px-2.5 py-1 bg-slate-100 text-slate-800 rounded-lg text-[11px] font-bold"
                  >
                    PDF
                  </button>
                  {confirmDeleteContractId === activeContract.id ? (
                    <button
                      onClick={() => handleDeleteContract(activeContract.id)}
                      className="px-2.5 py-1 bg-rose-600 text-white rounded-lg text-[10px] font-bold"
                    >
                      Confirm
                    </button>
                  ) : (
                    <button
                      onClick={() => setConfirmDeleteContractId(activeContract.id)}
                      className="p-1.5 bg-rose-50 hover:bg-rose-100 text-rose-600 rounded-lg border border-rose-200"
                      title="Delete Lease Contract"
                    >
                      <svg className="w-3.5 h-3.5" fill="none" stroke="currentColor" strokeWidth={2} viewBox="0 0 24 24">
                        <path strokeLinecap="round" strokeLinejoin="round" d="M19 7l-.867 12.142A2 2 0 0116.138 21H7.862a2 2 0 01-1.995-1.858L5 7m5 4v6m4-6v6m1-10V4a1 1 0 00-1-1h-4a1 1 0 00-1 1v3M4 7h16" />
                      </svg>
                    </button>
                  )}
                </div>
              </div>

              <div className="bg-slate-50 rounded-xl p-2.5 border border-slate-200 flex items-center justify-between text-xs">
                <div>
                  <p className="font-extrabold text-slate-900">{activeContract.lesseeName}</p>
                  <p className="text-[11px] text-slate-600">
                    Trader ({activeContract.lesseeVillage}) • {activeContract.lesseePhone}
                  </p>
                </div>
                <button
                  onClick={() =>
                    onTriggerMessage({
                      title: 'Lease Installment Statement',
                      recipientName: activeContract.lesseeName,
                      phone: activeContract.lesseePhone,
                      body: `Namaste ${activeContract.lesseeName},\nNSR Farms Lease Summary for ${
                        activeContract.title
                      }:\n• Total Contract Value: ${formatCurrency(
                        totalValue
                      )}\n• Received: ${formatCurrency(totalReceived)}\n• Pending Balance: ${formatCurrency(
                        totalBalance
                      )}\n• Last Permitted Harvest Date: ${formatDateDisplay(
                        activeContract.harvestCutoffDate
                      )}`,
                    })
                  }
                  className="px-3 py-1.5 bg-emerald-700 text-white rounded-xl text-[11px] font-bold"
                >
                  WhatsApp
                </button>
              </div>

              <div className="grid grid-cols-2 gap-2 text-[11px]">
                <div className="bg-teal-50/70 border border-teal-100 rounded-xl p-2">
                  <span className="text-teal-800 font-semibold block">Lease Period</span>
                  <span className="font-bold text-slate-900">
                    {formatDateDisplay(activeContract.startDate)} →{' '}
                    {formatDateDisplay(activeContract.endDate)}
                  </span>
                </div>
                <div className="bg-rose-50/80 border border-rose-200 rounded-xl p-2">
                  <span className="text-rose-800 font-semibold block">Harvest Cutoff (1m Prior)</span>
                  <span className="font-extrabold text-rose-900">
                    {formatDateDisplay(activeContract.harvestCutoffDate)}
                  </span>
                </div>
              </div>

              <div className="grid grid-cols-3 gap-2 text-center">
                <div className="bg-slate-100 rounded-xl p-2">
                  <span className="text-[10px] text-slate-600 font-semibold block">Total Value</span>
                  <span className="text-xs font-extrabold text-slate-900">
                    {formatCurrency(totalValue)}
                  </span>
                </div>
                <div className="bg-emerald-50 rounded-xl p-2 border border-emerald-200">
                  <span className="text-[10px] text-emerald-800 font-semibold block">Received</span>
                  <span className="text-xs font-extrabold text-emerald-900">
                    {formatCurrency(totalReceived)}
                  </span>
                </div>
                <div className="bg-amber-50 rounded-xl p-2 border border-amber-200">
                  <span className="text-[10px] text-amber-800 font-semibold block">Balance</span>
                  <span className="text-xs font-extrabold text-amber-900">
                    {formatCurrency(totalBalance)}
                  </span>
                </div>
              </div>

              {activeContract.termsNotes && (
                <div className="bg-amber-50/60 border border-amber-200 rounded-xl p-2.5 text-[11px] text-slate-700">
                  <span className="font-bold text-amber-900 block mb-0.5">
                    Agreement Terms & Endorsement Note:
                  </span>
                  {activeContract.termsNotes}
                </div>
              )}

              {(activeContract.frontImage || activeContract.backImage) && (
                <div className="flex gap-2 pt-1">
                  {activeContract.frontImage && (
                    <button
                      onClick={() => onOpenLightbox(activeContract.frontImage)}
                      className="px-3 py-1.5 bg-slate-100 rounded-xl text-[11px] font-bold text-slate-800"
                    >
                      View Front Page
                    </button>
                  )}
                  {activeContract.backImage && (
                    <button
                      onClick={() => onOpenLightbox(activeContract.backImage)}
                      className="px-3 py-1.5 bg-slate-100 rounded-xl text-[11px] font-bold text-slate-800"
                    >
                      View Back Endorsement
                    </button>
                  )}
                </div>
              )}
            </div>

            <div className="bg-white rounded-2xl p-3.5 border border-slate-200 shadow-sm space-y-2.5">
              <h4 className="text-xs font-bold uppercase tracking-wider text-slate-600">
                Installment Schedule ({activeContract.installments.length})
              </h4>
              {activeContract.installments.map((inst) => (
                <div
                  key={inst.id}
                  className={`p-3 rounded-xl border ${
                    inst.status === 'Paid'
                      ? 'bg-emerald-50/60 border-emerald-200'
                      : 'bg-amber-50/60 border-amber-200'
                  }`}
                >
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <span className="text-[10px] font-bold uppercase text-slate-500">
                        {inst.yearLabel} • Due {formatDateDisplay(inst.dueDate)}
                      </span>
                      <h5 className="text-xs font-extrabold text-slate-900">
                        {inst.installmentLabel}
                      </h5>
                      {inst.remarks && (
                        <p className="text-[11px] text-slate-600 mt-0.5">{inst.remarks}</p>
                      )}
                    </div>
                    <div className="text-right">
                      <p className="text-xs font-extrabold text-slate-900">
                        {formatCurrency(inst.amount)}
                      </p>
                      <div className="mt-1 flex items-center justify-end gap-1">
                        <button
                          onClick={() => toggleInstallmentPaid(activeContract.id, inst.id)}
                          className={`px-2.5 py-1 rounded-lg text-[10px] font-bold ${
                            inst.status === 'Paid'
                              ? 'bg-emerald-700 text-white'
                              : 'bg-amber-600 text-white'
                          }`}
                        >
                          {inst.status === 'Paid' ? 'Paid ✓' : 'Mark Paid'}
                        </button>
                        {confirmDeleteInstId === inst.id ? (
                          <button
                            onClick={() => handleDeleteInstallment(activeContract.id, inst.id)}
                            className="px-2 py-1 rounded-lg bg-rose-600 text-white text-[10px] font-bold"
                          >
                            Confirm
                          </button>
                        ) : (
                          <button
                            onClick={() => setConfirmDeleteInstId(inst.id)}
                            className="p-1 rounded-lg bg-rose-50 text-rose-600"
                            title="Delete Installment"
                          >
                            <svg className="w-3.5 h-3.5" fill="none" stroke="currentColor" strokeWidth={2} viewBox="0 0 24 24">
                              <path strokeLinecap="round" strokeLinejoin="round" d="M19 7l-.867 12.142A2 2 0 0116.138 21H7.862a2 2 0 01-1.995-1.858L5 7m5 4v6m4-6v6m1-10V4a1 1 0 00-1-1h-4a1 1 0 00-1 1v3M4 7h16" />
                            </svg>
                          </button>
                        )}
                      </div>
                    </div>
                  </div>
                </div>
              ))}
            </div>
          </div>
        );
      })()}
    </div>
  );
}

// ============================================================================
// 7. MORE / BACKUP, RESTORE & OFFLINE PWA VIEW
// ============================================================================
function MoreView({
  fields,
  wageCategories,
  sellers,
  farmExpCats,
  homeExpCats,
  wages,
  cocoaSales,
  expenses,
  employees,
  contracts,
  onForceCloudRefresh,
  onRestoreBackup,
  onResetDemo,
}) {
  const [restoreStatus, setRestoreStatus] = useState(null);

  const handleFullBackup = () => {
    const payload = {
      app: 'NSR Farms',
      version: '1.4.0',
      exportedAt: new Date().toISOString(),
      fields,
      wageCategories,
      sellers,
      farmExpCats,
      homeExpCats,
      wages,
      cocoaSales,
      expenses,
      employees,
      contracts,
    };
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `NSR_Farms_Full_Backup_${getTodayISO()}.json`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleImportJSON = (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      try {
        const parsed = JSON.parse(reader.result);
        if (!parsed || typeof parsed !== 'object' || (!parsed.wages && !parsed.cocoaSales && !parsed.expenses)) {
          setRestoreStatus({ type: 'err', text: 'Invalid NSR Farms JSON backup file.' });
          return;
        }
        onRestoreBackup(parsed);
        setRestoreStatus({
          type: 'ok',
          text: `Backup restored (${(parsed.wages || []).length} wages, ${(parsed.cocoaSales || []).length} cocoa sales, ${(parsed.expenses || []).length} expenses).`,
        });
      } catch {
        setRestoreStatus({ type: 'err', text: 'Could not parse JSON file. Please select a valid backup.' });
      }
    };
    reader.readAsText(file);
    e.target.value = '';
  };

  return (
    <div className="space-y-3.5">
      <div className="bg-white rounded-2xl p-4 border border-slate-200 shadow-sm space-y-3">
        <div>
          <h2 className="text-sm font-bold text-slate-900">NSR Farms Data, Backup & Restore</h2>
          <p className="text-xs text-slate-600 mt-1">
            All entries route automatically to their June–May Financial Year and stay cached offline on your device.
          </p>
        </div>

        {restoreStatus && (
          <div
            className={`p-2.5 rounded-xl text-xs font-semibold border ${
              restoreStatus.type === 'ok'
                ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
                : 'bg-rose-50 border-rose-200 text-rose-700'
            }`}
          >
            {restoreStatus.text}
          </div>
        )}

        <div className="grid grid-cols-2 gap-2">
          <button
            onClick={handleFullBackup}
            className="py-2.5 px-3 bg-emerald-800 text-white rounded-xl text-xs font-bold shadow text-center"
          >
            Download JSON Backup
          </button>
          <label className="py-2.5 px-3 bg-sky-800 text-white rounded-xl text-xs font-bold shadow text-center cursor-pointer flex items-center justify-center">
            <span>Restore JSON Backup</span>
            <input type="file" accept=".json,application/json" onChange={handleImportJSON} className="hidden" />
          </label>
        </div>

        <button
          onClick={onForceCloudRefresh}
          className="w-full py-2.5 px-3 bg-indigo-700 text-white rounded-xl text-xs font-bold shadow text-center"
        >
          Force Refresh from Supabase
        </button>

        <button
          onClick={onResetDemo}
          className="w-full py-2 px-3 bg-slate-100 text-slate-700 rounded-xl text-xs font-bold border border-slate-200"
        >
          Reset to Sample Data
        </button>
      </div>

      <div className="bg-white rounded-2xl p-4 border border-slate-200 shadow-sm text-xs space-y-1.5 text-slate-600">
        <h3 className="font-bold text-slate-900">Active Record Counts</h3>
        <p>• Daily Wage Entries: {wages.length}</p>
        <p>• Cocoa Sale Records: {cocoaSales.length}</p>
        <p>• Farm & Home Expenses: {expenses.length}</p>
        <p>• Permanent Employees: {employees.length}</p>
        <p>• Orchard Lease Contracts: {contracts.length}</p>
      </div>

      <div className="bg-emerald-50/80 rounded-2xl p-3.5 border border-emerald-200 text-[11px] text-emerald-950 space-y-1">
        <p className="font-bold">Offline PWA Ready</p>
        <p>
          Open your deployed GitHub Pages or Render link in Chrome/Safari and tap <strong>Add to Home Screen</strong> to install NSR Farms as an offline mobile app.
        </p>
      </div>
    </div>
  );
}
