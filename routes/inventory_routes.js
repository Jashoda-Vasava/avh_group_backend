const express = require('express');
const authMiddleware = require('../middleware/authMiddleware');
const { requireActivePlan } = require('../middleware/authMiddleware');
const catalogController = require('../controllers/catalogController');

const router = express.Router();

router.use(authMiddleware);
router.use(requireActivePlan);

router.get('/alerts', catalogController.inventoryAlerts);
router.post('/adjust', catalogController.adjustStock);
router.post('/bulk-stock-update', catalogController.bulkUploadProducts);

module.exports = router;
