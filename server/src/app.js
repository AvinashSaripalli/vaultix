const express = require('express');
const cors = require('cors');
const cookieParser = require('cookie-parser');
const helmet = require('helmet');
const morgan = require('morgan');
const path = require('path');

const { globalLimiter } = require('./utils/rateLimiters');
const { swaggerUi, swaggerSpec, swaggerUiOptions } = require('./docs/swagger');

const authRoutes = require('./routes/authRoutes');
const vaultRoutes = require('./routes/vaultRoutes');
const passwordRoutes = require('./routes/passwordRoutes');
const activityRoutes = require('./routes/activityRoutes');
const userRoutes = require('./routes/userRoutes');
const departmentRoutes = require('./routes/departmentRoutes');
const dashboardRoutes = require('./routes/dashboardRoutes');
const folderRoutes = require('./routes/folderRoutes');
const invitationRoutes = require('./routes/invitationRoutes');
const personalVaultRoutes = require('./routes/personalVaultRoutes');
const passwordShareRoutes = require('./routes/passwordShareRoutes');
const loginActivityRoutes = require('./routes/loginActivityRoutes');
const notificationRoutes = require('./routes/notificationRoutes');
const keyPairRoutes = require('./routes/keyPairRoutes');
const twoFactorRoutes = require('./routes/twoFactorRoutes');
const passwordHealthRoutes = require('./routes/passwordHealthRoutes');
const sessionRoutes = require('./routes/sessionRoutes');
const organizationPolicyRoutes = require('./routes/organizationPolicyRoutes');
const approvalRoutes = require('./routes/approvalRoutes');
const secureShareRoutes = require('./routes/secureShareRoutes');
const backupRoutes = require('./routes/backupRoutes');

const app = express();

app.disable('x-powered-by');

// When running behind a trusted reverse proxy (nginx/production), honor the
// real client IP (X-Forwarded-For) for rate-limiting and audit logs.
if (process.env.TRUST_PROXY === 'true' || process.env.NODE_ENV === 'production') {
  app.set('trust proxy', 1);
}

app.use(
  helmet({
    hsts: { maxAge: 31536000, includeSubDomains: true, preload: true },
    contentSecurityPolicy: {
      directives: {
        defaultSrc: ["'self'"],
        scriptSrc: ["'self'", "'unsafe-inline'"],
        styleSrc: ["'self'", "'unsafe-inline'"],
        imgSrc: ["'self'", "data:", "https:"],
        frameAncestors: ["'self'", "https://www.karnsphere.com"],
      },
    },
    crossOriginEmbedderPolicy: false,
    referrerPolicy: { policy: 'strict-origin-when-cross-origin' },
    crossOriginResourcePolicy: { policy: 'cross-origin' },
  })
);

app.use(morgan(process.env.NODE_ENV === 'production' ? 'combined' : ':method :url :status :response-time ms'));

const clientOrigins = (process.env.CLIENT_URL || '')
  .split(',')
  .map((o) => o.trim())
  .filter(Boolean);

const allowedMobileAndLocalOrigins = [
  'https://localhost',
  'capacitor://localhost',
  'ionic://localhost',
  'http://localhost',
  'http://localhost:5173',
  'http://localhost:3000',
];

app.use(
  cors({
    origin: (origin, callback) => {
      // Allow mobile apps, curl, server-to-server (where origin is undefined)
      if (!origin) return callback(null, true);
      if (
        clientOrigins.includes(origin) ||
        allowedMobileAndLocalOrigins.includes(origin) ||
        origin.startsWith('chrome-extension://')
      ) {
        return callback(null, true);
      }
      return callback(null, false);
    },
    credentials: true,
    allowedHeaders: ['Authorization', 'Content-Type'],
    methods: ['GET', 'POST', 'PUT', 'DELETE', 'PATCH'],
  })
);

app.use(cookieParser());

app.use(express.json({ limit: '1mb' }));

app.get('/api/health', (req, res) => {
  res.json({ message: 'API is running' });
});

// ─── SWAGGER OPENAPI DOCUMENTATION ───────────────────────────────────────────
app.get('/api-docs.json', (req, res) => {
  res.setHeader('Content-Type', 'application/json');
  res.send(swaggerSpec);
});
app.use('/api-docs', swaggerUi.serve, swaggerUi.setup(swaggerSpec, swaggerUiOptions));
app.get('/docs', (req, res) => res.redirect('/api-docs'));
app.get('/swagger', (req, res) => res.redirect('/api-docs'));

app.use('/assets', express.static(path.join(__dirname, 'assets')));

app.use('/api', globalLimiter);

app.use('/api/v1/auth', authRoutes);
app.use('/api/v1/vaults', vaultRoutes);
app.use('/api/v1/passwords', passwordRoutes);
app.use('/api/v1/activity', activityRoutes);
app.use('/api/v1/users', userRoutes);
app.use('/api/v1/departments', departmentRoutes);
app.use('/api/v1/dashboard', dashboardRoutes);
app.use('/api/v1/folders', folderRoutes);
app.use('/api/v1/invitations', invitationRoutes);
app.use('/api/v1/my-vault', personalVaultRoutes);
app.use('/api/v1/personal-vault', personalVaultRoutes);
app.use('/api/v1/password-shares', passwordShareRoutes);
app.use('/api/v1/login-activity', loginActivityRoutes);
app.use('/api/v1/notifications', notificationRoutes);
app.use('/api/v1/keypair', keyPairRoutes);
app.use('/api/v1/2fa', twoFactorRoutes);
app.use('/api/v1/password-health', passwordHealthRoutes);
app.use('/api/v1/sessions', sessionRoutes);
app.use('/api/v1/organization-policy', organizationPolicyRoutes);
app.use('/api/v1/admin-approvals', approvalRoutes);
app.use('/api/v1/secure-links', secureShareRoutes);
app.use('/api/v1/send', secureShareRoutes);
app.use('/api/v1/backup', express.json({ limit: '25mb' }), backupRoutes);

app.use('/api', (req, res) => {
  res.status(404).json({ message: 'API endpoint not found' });
});

app.use((err, req, res, next) => {
  console.error('Unhandled error:', err);
  res.status(500).json({ message: 'Internal server error' });
});

module.exports = app;
