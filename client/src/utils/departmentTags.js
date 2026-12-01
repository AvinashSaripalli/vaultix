export const DEPARTMENT_TAG_GROUPS = [
  {
    id: 'finance',
    name: 'Finance & Tax',
    description: 'Banking, tax filings, payroll, and corporate cards',
    itemTypes: ['CARD', 'BANK_ACCOUNT'],
    tags: [
      'Finance',
      'GST / Tax',
      'Banking-Corporate',
      'Payroll',
      'Vendor-Payments',
      'Corporate-Card',
      'Auditor-Access',
      'Reimbursements',
      'Invoicing',
    ],
  },
  {
    id: 'compliance',
    name: 'Compliance & Legal',
    description: 'ROC, MCA, FEMA, KYC documents, and regulatory filings',
    itemTypes: ['IDENTITY'],
    tags: [
      'Compliance',
      'MCA-V3 / ROC',
      'FEMA / RBI',
      'DSC / Token',
      'Director-KYC',
      'Secretarial',
      'Trademark / IP',
      'Legal-Agreements',
      'Audit-KYC',
    ],
  },
  {
    id: 'devops',
    name: 'DevOps & IT',
    description: 'Cloud infrastructure, servers, databases, and pipelines',
    itemTypes: ['SSH_KEY', 'DATABASE', 'API_TOKEN'],
    tags: [
      'DevOps',
      'Production',
      'Staging / QA',
      'Cloud / AWS / GCP',
      'Bastion / JumpHost',
      'Office-Network',
      'CI/CD-Pipeline',
      'Domain & DNS',
      'Database',
      'API-Keys',
      'Backup-Root',
    ],
  },
  {
    id: 'hr_admin',
    name: 'HR & Admin',
    description: 'Employee portals, recruitment, insurance, and office networks',
    itemTypes: ['WIFI'],
    tags: [
      'HR',
      'HRMS',
      'Recruitment / ATS',
      'Health-Insurance',
      'Background-Check',
      'Office-Admin',
      'Asset-Management',
      'Office-Network',
    ],
  },
  {
    id: 'marketing_sales',
    name: 'Sales & Marketing',
    description: 'CRM, ad accounts, social media, and client communications',
    itemTypes: ['LICENSE'],
    tags: [
      'Marketing',
      'CRM',
      'Ad-Accounts',
      'Social-Media',
      'Email-Campaigns',
      'SEO / Analytics',
      'Client-Portal',
      'Software-License',
    ],
  },
  {
    id: 'executive',
    name: 'Executive & Board',
    description: 'Founders, directors, cap table, and break-glass emergency keys',
    itemTypes: ['RECOVERY_CODE', 'SECURE_NOTE'],
    tags: [
      'Executive',
      'CapTable',
      'Banking-Signatory',
      'Confidential / NDA',
      'Master-Recovery',
      'Break-Glass',
      'Board-Secretarial',
    ],
  },
  {
    id: 'support_ops',
    name: 'Support & Ops',
    description: 'Helpdesk, payment gateways, and client support channels',
    itemTypes: ['LOGIN'],
    tags: [
      'Support',
      'Helpdesk',
      'Payment-Gateway',
      'Communication / VoIP',
      'Shared-Login',
      'Vendor-Portal',
    ],
  },
  {
    id: 'status',
    name: 'Status & Security',
    description: 'Access tier, 2FA requirements, and item lifecycle',
    itemTypes: [],
    tags: [
      'Active',
      'Shared',
      'Restricted',
      '2FA-Required',
      'Expiring-Soon',
      'Temporary',
      'Critical',
    ],
  },
];

export const ALL_DEPARTMENT_TAGS = Array.from(
  new Set(DEPARTMENT_TAG_GROUPS.flatMap((group) => group.tags))
);

export const getDefaultDepartmentForType = (itemType) => {
  if (!itemType) return 'finance';
  const match = DEPARTMENT_TAG_GROUPS.find((group) =>
    group.itemTypes.includes(itemType)
  );
  return match ? match.id : 'devops';
};

export const getQuickSuggestedTagsForType = (itemType) => {
  switch (itemType) {
    case 'CARD':
      return ['Corporate-Card', 'Finance', 'Vendor-Payments', 'Travel', 'Subscriptions'];
    case 'BANK_ACCOUNT':
      return ['Banking-Corporate', 'Finance', 'Payroll', 'GST / Tax', 'Vendor-Payments'];
    case 'IDENTITY':
      return ['Director-KYC', 'Compliance', 'MCA-V3 / ROC', 'FEMA / RBI', 'Employee'];
    case 'SSH_KEY':
      return ['Production', 'DevOps', 'Bastion / JumpHost', 'Staging / QA', 'CI/CD-Pipeline'];
    case 'DATABASE':
      return ['Production', 'Database', 'DevOps', 'Staging / QA', 'Analytics'];
    case 'API_TOKEN':
      return ['Production', 'Cloud / AWS / GCP', 'API-Keys', 'CI/CD-Pipeline', 'DevOps'];
    case 'WIFI':
      return ['Office-Network', 'Office-Admin', 'Guest-WiFi', 'Warehouse', 'DevOps'];
    case 'LICENSE':
      return ['Software-License', 'Marketing', 'Office-Admin', 'Expiring-Soon'];
    case 'RECOVERY_CODE':
      return ['Break-Glass', 'Master-Recovery', 'Executive', 'Backup-Root', 'Critical'];
    case 'SECURE_NOTE':
      return ['Confidential / NDA', 'Runbook / SOP', 'Infrastructure', 'Audit-KYC'];
    default:
      return ['Production', 'Finance', 'Client-Portal', 'Shared', 'Admin'];
  }
};

// Domain-to-Tag Mapping Rules for Real-World Services & Portals
export const DOMAIN_TAG_RULES = [
  // Indian Government, Tax & Compliance
  { pattern: /(?:^|\.)(?:gst|einvoice\d*|ewaybillgst|ewaybill)\.(?:gov|nic)\.in/i, tags: ['GST', 'GST / Tax', 'Compliance'] },
  { pattern: /ptax\.|tgct\.gov\.in/i, tags: ['Professional Tax', 'Payroll', 'Compliance'] },
  { pattern: /incometax(?:india)?\.(?:gov\.in|nic\.in)/i, tags: ['Income Tax', 'GST / Tax', 'Compliance'] },
  { pattern: /tin-nsdl\.com|tdscpc\.gov\.in/i, tags: ['TDS', 'Income Tax', 'GST / Tax'] },
  { pattern: /mca\.gov\.in/i, tags: ['MCA-V3 / ROC', 'Compliance', 'Secretarial'] },
  { pattern: /rbi\.org\.in/i, tags: ['FEMA / RBI', 'Compliance'] },
  { pattern: /dgft\.gov\.in|icegate\.gov\.in/i, tags: ['DGFT', 'Customs', 'Compliance'] },
  { pattern: /epfindia\.gov\.in|shramsuvidha\.gov\.in/i, tags: ['EPFO', 'Payroll', 'HR'] },
  { pattern: /esic\.(?:gov\.in|in)/i, tags: ['ESIC', 'Payroll', 'HR'] },
  { pattern: /stpionline\.stpi\.in/i, tags: ['STPI', 'Compliance'] },
  { pattern: /ccilindia-lei\.co\.in/i, tags: ['LEI', 'Compliance', 'Finance'] },
  { pattern: /cra-nsdl\.com/i, tags: ['NPS', 'Payroll', 'Finance'] },
  { pattern: /ngodarpan\.gov\.in/i, tags: ['Compliance', 'Secretarial'] },

  // Banking (Corporate & Retail)
  { pattern: /hdfcbank\.com/i, tags: ['Banking-Corporate', 'Finance'] },
  { pattern: /icicibank\.com/i, tags: ['Banking-Corporate', 'Finance'] },
  { pattern: /sbi\.co\.in|onlinesbi\.sbi/i, tags: ['Banking-Corporate', 'Finance'] },
  { pattern: /axisbank\.com/i, tags: ['Banking-Corporate', 'Finance'] },
  { pattern: /kotak\.com/i, tags: ['Banking-Corporate', 'Finance'] },
  { pattern: /indusind\.com/i, tags: ['Banking-Corporate', 'Finance'] },
  { pattern: /unionbankofindia|yesbank|bankofbaroda|pnbindia/i, tags: ['Banking-Corporate', 'Finance'] },

  // Payment Gateways & Accounting
  { pattern: /razorpay\.com/i, tags: ['Payment-Gateway', 'Finance', 'Production'] },
  { pattern: /stripe\.com/i, tags: ['Payment-Gateway', 'Finance', 'Production'] },
  { pattern: /cashfree\.com/i, tags: ['Payment-Gateway', 'Finance'] },
  { pattern: /payu\.in/i, tags: ['Payment-Gateway', 'Finance'] },
  { pattern: /zoho\.(?:com|in)\/books|books\.zoho/i, tags: ['Invoicing', 'Finance'] },
  { pattern: /quickbooks/i, tags: ['Invoicing', 'Finance'] },
  { pattern: /tallysolutions/i, tags: ['Invoicing', 'Finance'] },

  // Cloud & Infrastructure & Hosting
  { pattern: /aws\.amazon\.com|amazonaws\.com/i, tags: ['Cloud / AWS / GCP', 'DevOps', 'Production'] },
  { pattern: /cloud\.google\.com/i, tags: ['Cloud / AWS / GCP', 'DevOps', 'Production'] },
  { pattern: /portal\.azure\.com|azure\.com/i, tags: ['Cloud / AWS / GCP', 'DevOps', 'Production'] },
  { pattern: /github\.com/i, tags: ['CI/CD-Pipeline', 'DevOps'] },
  { pattern: /gitlab\.com/i, tags: ['CI/CD-Pipeline', 'DevOps'] },
  { pattern: /bitbucket\.org/i, tags: ['CI/CD-Pipeline', 'DevOps'] },
  { pattern: /cloudflare\.com/i, tags: ['Domain & DNS', 'DevOps'] },
  { pattern: /godaddy\.com/i, tags: ['Domain & DNS', 'DevOps'] },
  { pattern: /namecheap\.com/i, tags: ['Domain & DNS', 'DevOps'] },
  { pattern: /hostinger\.com/i, tags: ['DevOps', 'Production'] },
  { pattern: /digitalocean\.com/i, tags: ['Cloud / AWS / GCP', 'DevOps'] },
  { pattern: /vercel\.com|netlify\.com/i, tags: ['DevOps', 'Production'] },
  { pattern: /heroku\.com/i, tags: ['Cloud / AWS / GCP', 'DevOps'] },
  { pattern: /atlassian\.net|jira\.com/i, tags: ['DevOps', 'Shared'] },

  // HRMS & Payroll
  { pattern: /keka\.com/i, tags: ['HRMS', 'Payroll', 'HR'] },
  { pattern: /darwinbox\.com/i, tags: ['HRMS', 'Payroll', 'HR'] },
  { pattern: /zoho\.(?:com|in)\/people|people\.zoho/i, tags: ['HRMS', 'HR'] },
  { pattern: /greytip\.com|greythr\.com/i, tags: ['HRMS', 'Payroll', 'HR'] },
  { pattern: /linkedin\.com\/talent|linkedin\.com\/recruiter/i, tags: ['Recruitment / ATS', 'HR'] },
  { pattern: /naukri\.com/i, tags: ['Recruitment / ATS', 'HR'] },

  // CRM & Marketing
  { pattern: /hubspot\.com/i, tags: ['CRM', 'Marketing'] },
  { pattern: /salesforce\.com|force\.com/i, tags: ['CRM', 'Marketing'] },
  { pattern: /zoho\.(?:com|in)\/crm|crm\.zoho/i, tags: ['CRM', 'Marketing'] },
  { pattern: /ads\.google\.com/i, tags: ['Ad-Accounts', 'Marketing'] },
  { pattern: /facebook\.com\/ads|business\.facebook\.com/i, tags: ['Ad-Accounts', 'Marketing'] },
  { pattern: /mailchimp\.com|sendgrid\.com|brevo\.com/i, tags: ['Email-Campaigns', 'Marketing'] },
  { pattern: /semrush\.com|ahrefs\.com/i, tags: ['SEO / Analytics', 'Marketing'] },

  // Support & Comms & Workspace Mail
  { pattern: /zendesk\.com/i, tags: ['Helpdesk', 'Support'] },
  { pattern: /freshdesk\.com/i, tags: ['Helpdesk', 'Support'] },
  { pattern: /intercom\.com/i, tags: ['Helpdesk', 'Support'] },
  { pattern: /mail\.google\.com|outlook\.office(?:365)?\.com|login\.microsoftonline\.com/i, tags: ['Communication / VoIP', 'Office-Admin'] },
  { pattern: /slack\.com/i, tags: ['Communication / VoIP', 'Shared'] },
  { pattern: /zoom\.us/i, tags: ['Communication / VoIP'] },
];

/**
 * 36 Indian States and Union Territories with 2-letter codes & 2-digit GST prefix numbers.
 */
export const INDIAN_STATES_MAP = {
  ap: { code: 'AP', name: 'Andhra Pradesh', gstPrefix: '37' },
  ts: { code: 'TS', name: 'Telangana', gstPrefix: '36' },
  tg: { code: 'TS', name: 'Telangana', gstPrefix: '36' },
  ka: { code: 'KA', name: 'Karnataka', gstPrefix: '29' },
  mh: { code: 'MH', name: 'Maharashtra', gstPrefix: '27' },
  tn: { code: 'TN', name: 'Tamil Nadu', gstPrefix: '33' },
  dl: { code: 'DL', name: 'Delhi', gstPrefix: '07' },
  gj: { code: 'GJ', name: 'Gujarat', gstPrefix: '24' },
  kl: { code: 'KL', name: 'Kerala', gstPrefix: '32' },
  wb: { code: 'WB', name: 'West Bengal', gstPrefix: '19' },
  up: { code: 'UP', name: 'Uttar Pradesh', gstPrefix: '09' },
  hr: { code: 'HR', name: 'Haryana', gstPrefix: '06' },
  rj: { code: 'RJ', name: 'Rajasthan', gstPrefix: '08' },
  mp: { code: 'MP', name: 'Madhya Pradesh', gstPrefix: '23' },
  pb: { code: 'PB', name: 'Punjab', gstPrefix: '03' },
  or: { code: 'OD', name: 'Odisha', gstPrefix: '21' },
  od: { code: 'OD', name: 'Odisha', gstPrefix: '21' },
  ch: { code: 'CH', name: 'Chandigarh', gstPrefix: '04' },
  ga: { code: 'GA', name: 'Goa', gstPrefix: '30' },
  br: { code: 'BR', name: 'Bihar', gstPrefix: '10' },
  jh: { code: 'JH', name: 'Jharkhand', gstPrefix: '20' },
  as: { code: 'AS', name: 'Assam', gstPrefix: '18' },
  uk: { code: 'UK', name: 'Uttarakhand', gstPrefix: '05' },
  ut: { code: 'UK', name: 'Uttarakhand', gstPrefix: '05' },
  hp: { code: 'HP', name: 'Himachal Pradesh', gstPrefix: '02' },
  jk: { code: 'JK', name: 'Jammu & Kashmir', gstPrefix: '01' },
  py: { code: 'PY', name: 'Puducherry', gstPrefix: '34' },
  ct: { code: 'CG', name: 'Chhattisgarh', gstPrefix: '22' },
  cg: { code: 'CG', name: 'Chhattisgarh', gstPrefix: '22' },
};

/**
 * Detects Indian State from Title, URL, or Login (GSTIN prefix / suffix).
 */
export const detectStateFromInput = (title = '', url = '', login = '') => {
  const cleanTitle = (title || '').trim();
  const cleanLogin = (login || '').trim();
  const cleanUrl = (url || '').trim().toLowerCase();

  // 1. Check GSTIN pattern in Login (first 2 digits map to state GST prefix)
  if (/^\d{2}[A-Z]{5}\d{4}[A-Z]{1}[1-9A-Z]{1}Z[0-9A-Z]{1}/i.test(cleanLogin)) {
    const gstPrefix = cleanLogin.slice(0, 2);
    for (const info of Object.values(INDIAN_STATES_MAP)) {
      if (info.gstPrefix === gstPrefix) {
        return info;
      }
    }
  }

  // 2. Check Title with separator normalization (e.g. Einvoice_AP, Einvoice-AP, Einvoice AP, [AP], (AP))
  const normalizedTitleTokens = cleanTitle.replace(/[_\-()[\]/\\.,:]+/g, ' ').trim();
  const normalizedLoginTokens = cleanLogin.replace(/[_\-()[\]/\\.,:]+/g, ' ').trim();

  for (const [key, info] of Object.entries(INDIAN_STATES_MAP)) {
    const isCommonWord = ['as', 'or', 'in', 'to', 'at', 'is', 'on'].includes(key);
    const fullStateRe = new RegExp(`\\b${info.name.replace(/\s+/g, '\\s*')}\\b`, 'i');
    const tokenRe = new RegExp(`\\b${key}\\b`, 'i');

    if (fullStateRe.test(normalizedTitleTokens)) {
      return info;
    }

    if (!isCommonWord && tokenRe.test(normalizedTitleTokens)) {
      return info;
    }

    // For common words (as, or, in, etc.), require explicit delimiter in raw title (e.g. _OR, -AS)
    if (isCommonWord && new RegExp(`(?:^|[\\s_\\-()\\[\\]/])${key}(?:$|[\\s_\\-()\\[\\]/])`, 'i').test(cleanTitle)) {
      return info;
    }
  }

  // 3. Check delimited state code in Login when in tax/portal context (avoids substring false positives like "apporchid" -> "ap")
  const isComplianceContext = /gst|invoice|eway|tax|vat|mca|pt/i.test(`${cleanTitle} ${cleanUrl}`);
  if (isComplianceContext && normalizedLoginTokens.includes(' ')) {
    for (const [key, info] of Object.entries(INDIAN_STATES_MAP)) {
      if (!['as', 'or', 'in', 'to', 'at', 'is', 'on'].includes(key)) {
        if (new RegExp(`\\b${key}\\b`, 'i').test(normalizedLoginTokens)) {
          return info;
        }
      }
    }
  }

  // 4. Check URL domain / subdomain for state names (e.g., tg.gov.in, tgct.gov.in, ap.gov.in, karnataka.gov.in)
  for (const [key, info] of Object.entries(INDIAN_STATES_MAP)) {
    if (
      cleanUrl.includes(`${key}.gov.in`) ||
      cleanUrl.includes(`${key}ct.gov.in`) ||
      cleanUrl.includes(`${info.name.toLowerCase().replace(/\s+/g, '')}.gov.in`)
    ) {
      return info;
    }
  }

  return null;
};

/**
 * Extracts a clean domain and hostname from any URL string.
 */
export const extractHostname = (url) => {
  if (!url || typeof url !== 'string') return '';
  const clean = url.trim();
  if (!clean) return '';
  try {
    const withProto = clean.match(/^https?:\/\//i) ? clean : `https://${clean}`;
    const parsed = new URL(withProto);
    return parsed.hostname.toLowerCase();
  } catch {
    return clean
      .replace(/^https?:\/\//i, '')
      .split('/')[0]
      .split('?')[0]
      .split(':')[0]
      .toLowerCase();
  }
};

/**
 * Resolves smart suggested tags for a given URL based on:
 * 1. Vault historical memory (if another item with this domain has tags)
 * 2. Service/domain rules (GST, MCA, HDFC, AWS, etc.)
 * 3. Environment subdomain heuristics (staging.*, dev.*, prod.*)
 */
export const getTagsForUrl = (url, existingVaultItems = []) => {
  const host = extractHostname(url);
  if (!host || host.length < 3) return { domain: '', tags: [] };

  const cleanUrlLower = (url || '').trim().toLowerCase();
  const detectedTags = new Set();

  // Tier 1: Check Vault Memory (prioritize what the organization already uses for this domain)
  if (Array.isArray(existingVaultItems) && existingVaultItems.length > 0) {
    existingVaultItems.forEach((item) => {
      const itemUrl = item.url || item.fields?.url || item.fields?.baseUrl;
      if (!itemUrl) return;
      const itemHost = extractHostname(itemUrl);
      if (itemHost && (itemHost === host || host.endsWith(`.${itemHost}`) || itemHost.endsWith(`.${host}`))) {
        (item.tags || []).forEach((t) => {
          const name = typeof t === 'string' ? t : t?.tag?.name;
          if (name && name.trim()) detectedTags.add(name.trim());
        });
      }
    });
  }

  // Tier 2: Check Domain Rules (match against host + path so path-based rules like zoho.com/books also match)
  for (const rule of DOMAIN_TAG_RULES) {
    if (rule.pattern.test(host) || rule.pattern.test(cleanUrlLower)) {
      rule.tags.forEach((tag) => detectedTags.add(tag));
    }
  }

  // Tier 3: Subdomain Environment Detection
  if (/^(staging|qa|test|stage)\./i.test(host)) {
    detectedTags.add('Staging / QA');
  } else if (/^(dev|sandbox|local)\./i.test(host)) {
    detectedTags.add('Development');
  } else if (/^(prod|production)\./i.test(host)) {
    detectedTags.add('Production');
  } else if (/^(admin|portal|client)\./i.test(host)) {
    detectedTags.add('Client-Portal');
  }

  return {
    domain: host,
    tags: Array.from(detectedTags),
  };
};

/**
 * Resolves context-aware, composite smart tag suggestions based on:
 * 1. Title / Name (e.g. Einvoice_AP, GST Portal TS, MCA Director Login)
 * 2. Website URL / Host (e.g. einvoice1.gst.gov.in, mca.gov.in)
 * 3. Login / Username (e.g. ibckap2013, GSTIN 37AAACB...)
 * 4. Folder Name context (e.g. Aaroghya Distribution Private Limited)
 * 5. State detection (AP, TS, KA, MH, TN, DL, etc. synthesized into 'GST AP', 'E-Invoice AP')
 * 6. Historical Vault memory
 */
export const getSmartSuggestedTags = ({
  title = '',
  url = '',
  login = '',
  folderName = '',
  existingVaultItems = [],
} = {}) => {
  const host = extractHostname(url);
  const cleanUrlLower = (url || '').trim().toLowerCase();
  const cleanTitle = (title || '').trim();
  // Normalize separators (_, -, ., /) so titles like "ADMIRON_GST_AP" match \b boundaries
  const titleNormalized = cleanTitle.replace(/[_\-()[\]/\\.,:]+/g, ' ').toLowerCase();
  const cleanLogin = (login || '').trim();
  const stateInfo = detectStateFromInput(cleanTitle, url, cleanLogin);

  const autoFillTags = new Set();
  const smartTags = new Set();
  const categoryTags = new Set();
  const vaultMemoryTags = new Set();
  const sameFolderMemoryTags = new Set();

  const hasTitleOrUrl = Boolean(cleanTitle || host);

  if (hasTitleOrUrl) {
    // --- GST / E-Invoice / E-Waybill Engine ---
    const isGstDomain = /(?:^|\.)(?:gst|einvoice\d*|ewaybillgst|ewaybill)\.(?:gov|nic)\.in/i.test(host);
    const isGstTitle = /\b(gst|gstr|einvoice|e invoice|eway|e waybill|ewaybill)\b/i.test(titleNormalized);

    if (isGstDomain || isGstTitle) {
      const isEinvoice = /\be ?invoice\b|einvoice/i.test(titleNormalized) || /einvoice/i.test(host);
      const isEway = /\be ?way ?bill\b|eway/i.test(titleNormalized) || /ewaybill/i.test(host);

      if (isEinvoice) {
        if (stateInfo) {
          smartTags.add(`E-Invoice ${stateInfo.code}`);
          autoFillTags.add(`E-Invoice ${stateInfo.code}`);
        }
        smartTags.add('E-Invoice');
        autoFillTags.add('E-Invoice');
      }
      if (isEway) {
        if (stateInfo) {
          smartTags.add(`E-Waybill ${stateInfo.code}`);
          autoFillTags.add(`E-Waybill ${stateInfo.code}`);
        }
        smartTags.add('E-Waybill');
        autoFillTags.add('E-Waybill');
      }

      if (stateInfo) {
        smartTags.add(`GST ${stateInfo.code}`);
        autoFillTags.add(`GST ${stateInfo.code}`);
      } else {
        // Only suggest speculative states as optional 1-click pills (do not auto-fill random states)
        const existingStateGstTags = new Set();
        if (Array.isArray(existingVaultItems)) {
          existingVaultItems.forEach((item) => {
            (item.tags || []).forEach((t) => {
              const name = typeof t === 'string' ? t : t?.tag?.name;
              if (name && /^gst\s+[a-z]{2}$/i.test(name.trim())) {
                existingStateGstTags.add(name.trim().toUpperCase());
              }
            });
          });
        }
        existingStateGstTags.forEach((t) => smartTags.add(t));
        ['GST AP', 'GST TS', 'GST KA', 'GST MH', 'GST TN', 'GST DL'].forEach((st) => smartTags.add(st));
      }

      smartTags.add('GST');
      autoFillTags.add('GST');
      autoFillTags.add('GST / Tax');
      categoryTags.add('GST / Tax');
      categoryTags.add('Compliance');
      categoryTags.add('Finance');
    }

    // --- Income Tax & TDS Engine ---
    const isItDomain = /(?:incometax(?:india)?|tin-nsdl|tdscpc)\.(?:gov\.in|nic\.in|com)/i.test(host);
    const isItTitle = /\b(itr|income tax|efiling|e filing|tds|traces|tan|pan|form 16|form 26as)\b/i.test(titleNormalized);

    if (isItDomain || isItTitle) {
      if (/\b(tds|traces)\b/i.test(titleNormalized) || /tdscpc/i.test(host)) {
        smartTags.add('TDS');
        autoFillTags.add('TDS');
      }
      smartTags.add('Income Tax');
      autoFillTags.add('Income Tax');
      autoFillTags.add('GST / Tax');
      categoryTags.add('GST / Tax');
      categoryTags.add('Tax Filing');
      categoryTags.add('Compliance');
      categoryTags.add('Finance');
    }

    // --- MCA & ROC Engine ---
    const isMcaDomain = /mca\.gov\.in/i.test(host);
    const isMcaTitle = /\b(mca|roc|v3 portal|mca v3|din|director kyc|form mgt|dir 3|xbrl|complyrelax)\b/i.test(titleNormalized);

    if (isMcaDomain || isMcaTitle) {
      if (/\b(director|din|kyc)\b/i.test(titleNormalized)) {
        smartTags.add('Director-KYC');
        autoFillTags.add('Director-KYC');
      }
      if (stateInfo) {
        smartTags.add(`ROC ${stateInfo.code}`);
        autoFillTags.add(`ROC ${stateInfo.code}`);
      }
      smartTags.add('MCA-V3 / ROC');
      autoFillTags.add('MCA-V3 / ROC');
      autoFillTags.add('Compliance');
      categoryTags.add('Compliance');
      categoryTags.add('Secretarial');
    }

    // --- Professional Tax (PT) Engine ---
    const isPtDomain = /ptax\.|tgct\.gov\.in/i.test(host);
    const isPtTitle = /\b(pt|ptrc|ptec|professional tax)\b/i.test(titleNormalized);
    if (isPtDomain || isPtTitle) {
      if (stateInfo) {
        smartTags.add(`PT ${stateInfo.code}`);
        autoFillTags.add(`PT ${stateInfo.code}`);
      } else {
        ['PT AP', 'PT TS', 'PT KA', 'PT MH'].forEach((st) => smartTags.add(st));
      }
      smartTags.add('Professional Tax');
      autoFillTags.add('Professional Tax');
      autoFillTags.add('Payroll');
      categoryTags.add('Payroll');
      categoryTags.add('Compliance');
    }

    // --- EPFO & ESIC Engine ---
    const isEpfoDomain = /(?:epfindia|shramsuvidha)\.gov\.in|esic\.(?:gov\.in|in)/i.test(host);
    const isEpfoTitle = /\b(epfo|pf|uan|esic|esi|shram suvidha|provident fund)\b/i.test(titleNormalized);

    if (isEpfoDomain || isEpfoTitle) {
      if (/\b(esic|esi)\b/i.test(titleNormalized) || /esic/i.test(host)) {
        smartTags.add('ESIC');
        autoFillTags.add('ESIC');
      } else {
        smartTags.add('EPFO');
        autoFillTags.add('EPFO');
        if (stateInfo) {
          smartTags.add(`PF ${stateInfo.code}`);
          autoFillTags.add(`PF ${stateInfo.code}`);
        }
      }
      autoFillTags.add('Payroll');
      categoryTags.add('Payroll');
      categoryTags.add('HR');
      categoryTags.add('Compliance');
    }

    // --- Customs, DGFT, FEMA, STPI, LEI, NPS Engine ---
    const isCustomsDomain = /(?:icegate|dgft|ngodarpan)\.gov\.in|rbi\.org\.in|stpionline\.stpi\.in|ccilindia-lei\.co\.in|cra-nsdl\.com/i.test(host);
    const isCustomsTitle = /\b(icegate|dgft|customs|iec|fema|rbi|foreign trade|stpi|lei|nps|darpan|trademark)\b/i.test(titleNormalized);

    if (isCustomsDomain || isCustomsTitle) {
      if (/\b(icegate|customs)\b/i.test(titleNormalized) || /icegate/i.test(host)) {
        smartTags.add('Customs');
        autoFillTags.add('Customs');
      }
      if (/\b(dgft|iec)\b/i.test(titleNormalized) || /dgft/i.test(host)) {
        smartTags.add('DGFT');
        autoFillTags.add('DGFT');
      }
      if (/\b(fema|rbi)\b/i.test(titleNormalized) || /rbi/i.test(host)) {
        smartTags.add('FEMA / RBI');
        autoFillTags.add('FEMA / RBI');
      }
      if (/\bstpi\b/i.test(titleNormalized) || /stpi/i.test(host)) {
        smartTags.add('STPI');
        autoFillTags.add('STPI');
      }
      if (/\blei\b/i.test(titleNormalized) || /ccilindia-lei/i.test(host)) {
        smartTags.add('LEI');
        autoFillTags.add('LEI');
      }
      if (/\bnps\b/i.test(titleNormalized) || /cra-nsdl/i.test(host)) {
        smartTags.add('NPS');
        autoFillTags.add('NPS');
      }
      autoFillTags.add('Compliance');
      categoryTags.add('Compliance');
      categoryTags.add('Import Export');
    }

    // --- Banking Engine ---
    const isBankDomain = /hdfcbank|icicibank|onlinesbi|sbi\.co\.in|axisbank|kotak|indusind|yesbank|bankofbaroda|pnbindia|unionbank/i.test(host);
    const isBankTitle = /\b(bank|netbanking|enet|corporate banking|current account|hdfc|icici|sbi|axis bank|kotak)\b/i.test(titleNormalized);

    if (isBankDomain || isBankTitle) {
      smartTags.add('Banking-Corporate');
      autoFillTags.add('Banking-Corporate');
      autoFillTags.add('Finance');
      categoryTags.add('Finance');
      categoryTags.add('Vendor-Payments');
    }

    // --- Accounting & ERP Engine ---
    const isAccountingDomain = /zoho\.(?:com|in)\/books|books\.zoho|quickbooks|tallysolutions/i.test(cleanUrlLower);
    const isAccountingTitle = /\b(tally|zoho books|quickbooks|accounting|billing|invoicing)\b/i.test(titleNormalized);
    if (isAccountingDomain || isAccountingTitle) {
      smartTags.add('Invoicing');
      autoFillTags.add('Invoicing');
      autoFillTags.add('Finance');
      categoryTags.add('Finance');
    }

    // --- HRMS & Payroll SaaS Engine ---
    const isHrmsDomain = /keka\.com|darwinbox\.com|greytip\.com|greythr\.com|zoho\.(?:com|in)\/people|people\.zoho|naukri\.com/i.test(cleanUrlLower);
    const isHrmsTitle = /\b(keka|greythr|greytip|darwinbox|hrms|payroll|recruitment)\b/i.test(titleNormalized);
    if (isHrmsDomain || isHrmsTitle) {
      smartTags.add('HRMS');
      autoFillTags.add('HRMS');
      autoFillTags.add('HR');
      categoryTags.add('HR');
      categoryTags.add('Payroll');
    }

    // --- Workspace Mail & Comms Engine ---
    const isCommsDomain = /mail\.google\.com|outlook\.office(?:365)?\.com|login\.microsoftonline\.com|slack\.com|zoom\.us/i.test(cleanUrlLower);
    const isCommsTitle = /\b(gmail|outlook|webmail|zoho mail|zoom|slack|microsoft teams)\b/i.test(titleNormalized);
    if (isCommsDomain || isCommsTitle) {
      smartTags.add('Communication / VoIP');
      autoFillTags.add('Communication / VoIP');
      categoryTags.add('Office-Admin');
    }

    // --- Cloud & DevOps Engine ---
    const isCloudDomain = /aws\.amazon|amazonaws|azure|cloud\.google|digitalocean|hostinger|cloudflare|github|gitlab|vercel|netlify|godaddy|namecheap/i.test(host);
    const isCloudTitle = /\b(aws|azure|gcp|devops|production|staging|database|kubernetes|docker|cloud|github|gitlab|cloudflare|dns|domain)\b/i.test(titleNormalized);

    if (isCloudDomain || isCloudTitle) {
      if (/\b(prod|production)\b/i.test(titleNormalized) || /\b(prod|production)\./i.test(host)) {
        smartTags.add('Production');
        autoFillTags.add('Production');
      } else if (/\b(staging|qa|test|uat|sandbox|dev)\b/i.test(titleNormalized) || /^(staging|qa|test|stage|dev|sandbox)\./i.test(host)) {
        smartTags.add('Staging / QA');
        autoFillTags.add('Staging / QA');
      }

      if (/github|gitlab|bitbucket/i.test(host) || /\b(github|gitlab|ci cd)\b/i.test(titleNormalized)) {
        smartTags.add('CI/CD-Pipeline');
        autoFillTags.add('CI/CD-Pipeline');
      } else if (/cloudflare|godaddy|namecheap/i.test(host) || /\b(dns|domain)\b/i.test(titleNormalized)) {
        smartTags.add('Domain & DNS');
        autoFillTags.add('Domain & DNS');
      } else {
        smartTags.add('Cloud / AWS / GCP');
        autoFillTags.add('Cloud / AWS / GCP');
      }
      autoFillTags.add('DevOps');
      categoryTags.add('DevOps');
    }
  }

  // --- Vault Memory: match existing items by domain or state ---
  if (hasTitleOrUrl && Array.isArray(existingVaultItems) && existingVaultItems.length > 0) {
    const cleanFolderName = (folderName || '').trim().toLowerCase();

    existingVaultItems.forEach((item) => {
      const itemUrl = item.url || item.fields?.url || item.fields?.baseUrl;
      const itemTitle = (item.name || item.title || '').toLowerCase();
      const itemHost = itemUrl ? extractHostname(itemUrl) : '';
      const itemFolderName = (item.folder?.name || item.folderName || '').trim().toLowerCase();

      const isDomainMatch = host && itemHost && (itemHost === host || host.endsWith(`.${itemHost}`) || itemHost.endsWith(`.${host}`));
      const isStateMatch = stateInfo && itemTitle.includes(stateInfo.code.toLowerCase());
      const isSameFolder = Boolean(cleanFolderName && itemFolderName && cleanFolderName === itemFolderName);

      if (isDomainMatch || isStateMatch) {
        (item.tags || []).forEach((t) => {
          const name = typeof t === 'string' ? t : t?.tag?.name;
          if (name && name.trim()) {
            const cleanTag = name.trim();
            vaultMemoryTags.add(cleanTag);
            if (isDomainMatch && isSameFolder) {
              sameFolderMemoryTags.add(cleanTag);
            }
          }
        });
      }
    });
  }

  // Fallback to URL-based domain rules / subdomain heuristics if no specific engine fired
  if (hasTitleOrUrl && smartTags.size === 0) {
    for (const rule of DOMAIN_TAG_RULES) {
      if (rule.pattern.test(host) || rule.pattern.test(cleanUrlLower)) {
        rule.tags.forEach((tag) => {
          smartTags.add(tag);
          if (autoFillTags.size < 2) autoFillTags.add(tag);
        });
      }
    }

    if (/^(staging|qa|test|stage)\./i.test(host)) {
      smartTags.add('Staging / QA');
      autoFillTags.add('Staging / QA');
    } else if (/^(dev|sandbox|local)\./i.test(host)) {
      smartTags.add('Development');
      autoFillTags.add('Development');
    } else if (/^(prod|production)\./i.test(host)) {
      smartTags.add('Production');
      autoFillTags.add('Production');
    } else if (/^(admin|portal|client)\./i.test(host)) {
      smartTags.add('Client-Portal');
      autoFillTags.add('Client-Portal');
    }

    if (autoFillTags.size === 0 && sameFolderMemoryTags.size > 0) {
      Array.from(sameFolderMemoryTags)
        .slice(0, 2)
        .forEach((t) => autoFillTags.add(t));
    }
  }

  // Cap autoFillTags at 3 high-confidence tags so items never get over-tagged
  const finalAutoFillTags = Array.from(autoFillTags).slice(0, 3);
  const autoFillLowerSet = new Set(finalAutoFillTags.map((t) => t.toLowerCase()));

  // Build combined priority list (allSuggestions) and optional (non-auto-filled) list
  const allSuggestions = Array.from(
    new Set([
      ...finalAutoFillTags,
      ...Array.from(smartTags),
      ...Array.from(categoryTags),
      ...Array.from(vaultMemoryTags),
    ])
  );

  const optionalTags = allSuggestions.filter(
    (t) => !autoFillLowerSet.has(t.toLowerCase())
  );

  return {
    domain: host,
    state: stateInfo ? stateInfo.code : null,
    stateName: stateInfo ? stateInfo.name : null,
    autoFillTags: finalAutoFillTags,
    optionalTags,
    smartTags: Array.from(smartTags),
    categoryTags: Array.from(categoryTags),
    vaultMemoryTags: Array.from(vaultMemoryTags),
    allSuggestions,
  };
};
