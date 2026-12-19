const express = require('express');
const router = express.Router();
const { authenticate, require2faIfEnforced } = require('../middlewares/authMiddleware');
const { exportFullBackup, restoreFullBackup, getBackupHistory } = require('../controllers/backupController');

router.get('/history', authenticate, require2faIfEnforced, getBackupHistory);
router.get('/export', authenticate, require2faIfEnforced, exportFullBackup);
router.post('/restore', authenticate, require2faIfEnforced, restoreFullBackup);

module.exports = router;
