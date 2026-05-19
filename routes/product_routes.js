const express = require('express');
const authMiddleware = require('../middleware/authMiddleware');
const { requireActivePlan } = require('../middleware/authMiddleware');
const catalogController = require('../controllers/catalogController');

const router = express.Router();

router.use(authMiddleware);
router.use(requireActivePlan);

router.get('/', catalogController.listProducts);
router.get('/export', catalogController.exportProducts);
router.post('/', catalogController.createProduct);
router.post('/bulk-upload', catalogController.bulkUploadProducts);
router.get('/:id/stock-link', catalogController.getStockLink);
router.put('/:id/stock-link', catalogController.updateStockLink);
router.patch('/:id', catalogController.updateProduct);
router.delete('/:id', catalogController.deleteProduct);

module.exports = router;
