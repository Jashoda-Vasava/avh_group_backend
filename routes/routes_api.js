const express        = require('express');
const authController = require('../controllers/authController');
const contactController = require('../controllers/contactController');
const authMiddleware = require('../middleware/authMiddleware');
const router = express.Router();

router.post('/register',   authController.register);
router.post('/verify-otp', authController.verifyOtp);
router.post('/resend-otp', authController.resendOtp);
router.post('/login',      authController.login);
router.post('/admin-login', authController.adminLogin);
router.post('/contact', contactController.createLead);
router.get('/public-jobs', authController.listJobs);
router.post('/public-jobs/:id/apply', authController.applyJob);
router.post('/change-password', authMiddleware, authController.changePassword);
router.post('/renew-plan', authMiddleware, authController.renewPlan);
router.get('/staff-users', authMiddleware, authController.listStaffUsers);
router.post('/staff-users', authMiddleware, authController.createStaffUser);
router.put('/staff-users/:id', authMiddleware, authController.updateStaffUser);
router.delete('/staff-users/:id', authMiddleware, authController.deleteStaffUser);
router.get('/staff-notifications', authMiddleware, authController.listStaffNotifications);
router.post('/staff-notifications', authMiddleware, authController.createStaffNotification);
router.post('/staff-notifications/seen', authMiddleware, authController.markStaffNotificationsSeen);
router.post('/staff-notifications/:id/reply', authMiddleware, authController.replyStaffNotification);
router.get('/leave-requests', authMiddleware, authController.listLeaveRequests);
router.post('/leave-requests', authMiddleware, authController.createLeaveRequest);
router.put('/leave-requests/:id', authMiddleware, authController.updateLeaveRequest);
router.get('/jobs', authMiddleware, authController.listJobs);
router.post('/jobs', authMiddleware, authController.createJob);
router.put('/jobs/:id/status', authMiddleware, authController.updateJobStatus);
router.delete('/jobs/:id', authMiddleware, authController.deleteJob);
router.post('/jobs/:id/apply', authMiddleware, authController.applyJob);
router.get('/job-applications', authMiddleware, authController.listJobApplications);
router.get('/job-applications/:id/pdf', authMiddleware, authController.downloadJobApplicationPdf);
router.get('/job-applications/:id/file/:kind', authMiddleware, authController.downloadJobApplicationFile);
router.delete('/job-applications/:id', authMiddleware, authController.deleteJobApplication);
router.get('/account', authMiddleware, authController.accountDetails);
router.put('/account', authMiddleware, authController.updateAccount);
router.get('/billing-pdf', authMiddleware, authController.billingPdf);
router.get('/health',      authController.health);




module.exports = router;
