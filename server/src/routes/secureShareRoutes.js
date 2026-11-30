const express = require('express');
const { authenticate } = require('../middlewares/authMiddleware');
const {
  createSecureShare,
  getSecureShare,
} = require('../controllers/secureShareController');

const router = express.Router();

// Public endpoint to view a secure share link (no auth required)
router.get('/:id', getSecureShare);

// Authenticated endpoint to generate a secure share link
router.post('/', authenticate, createSecureShare);

module.exports = router;
