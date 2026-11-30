const express = require('express');
const { authenticate } = require('../middlewares/authMiddleware');

const {
  sharePassword,
  getSharedWithMe,
  removePasswordShare,
  getPasswordShares,
} = require('../controllers/passwordShareController');

const router = express.Router();

router.use(authenticate);

router.get('/shared-with-me', getSharedWithMe);
router.get('/:passwordId/shares', getPasswordShares);
router.post('/:passwordId/share', sharePassword);
router.post('/:passwordId', sharePassword);
router.delete('/:shareId', removePasswordShare);

module.exports = router;