const router = require('express').Router();
const { authenticateMember } = require('../middleware/memberAuth');
const { upload, uploadFor } = require('../middleware/upload');
const c = require('../controllers/memberPortalController');
const { getAnnualGivingStatement } = require('../controllers/givingController');
const { addBlockoutDate, getBlockoutDates, deleteBlockoutDate } = require('../controllers/servicePlansController');
const { getMyPastoralAppointments, acknowledgeMyAppointment } = require('../controllers/pastoralAppointmentsController');

router.use(authenticateMember);

router.get('/home', c.getHome);

router.get('/profile', c.getProfile);
router.patch('/profile', c.updateProfile);
router.post('/avatar', uploadFor('avatars'), upload.single('avatar'), c.uploadAvatar);
router.get('/export', c.exportMemberData);

router.get('/affiliations', c.getAffiliations);

// Giving (record & interactive giving)
router.get('/giving', c.getGiving);
router.get('/giving/statement', getAnnualGivingStatement);
router.get('/giving/options', c.getGivingOptions);
router.post('/giving/initiate', c.initiatePortalGiving);
router.get('/giving/virtual-account', c.getMyVirtualAccount);
router.post('/giving/virtual-account', c.generateMyVirtualAccount);

// Events
router.get('/events', c.getEvents);

// Birthdays
router.get('/birthdays', c.getBirthdays);

// Announcements & Messages
router.get('/announcements', c.getAnnouncements);

// Media Library
router.get('/media', c.getMediaItems);
router.get('/media/:id', c.getMediaItem);

router.get('/prayer-requests', c.listMyPrayerRequests);
router.post('/prayer-requests', c.submitPrayerRequest);

router.get('/welfare/packages', c.listWelfarePackages);
router.get('/welfare/applications', c.listMyWelfareApplications);
router.post('/welfare/applications', c.submitWelfareRequest);

router.get('/counseling', c.listMyCounselingSessions);
router.post('/counseling', c.submitCounselingRequest);

router.get('/fellowship', c.getMyFellowship);
router.get('/fellowship/browse', c.browseNearbyFellowships);
router.post('/fellowship/join', c.submitFellowshipJoinRequest);
router.post('/fellowship/reports', c.submitMemberCellReport);

// Daily Devotionals
router.get('/devotionals/today', c.getTodayDevotional);
router.get('/devotionals', c.listDevotionals);
router.get('/devotionals/:date', c.getDevotionalByDate);

// Discipleship & Training
router.get('/discipleship/courses', c.listMyDiscipleshipCourses);
router.get('/discipleship/courses/:id', c.getMyDiscipleshipCourseDetails);
router.post('/discipleship/courses/:id/enroll', c.enrollInDiscipleshipCourse);
router.post('/discipleship/lessons/:lessonId/complete', c.completeLessonProgress);

// Push Notifications & Notification Preferences
router.get('/push/vapid-key', c.getPushVapidKey);
router.post('/push/subscribe', c.subscribePush);
router.post('/push/unsubscribe', c.unsubscribePush);
router.post('/push/test', c.sendTestPush);
router.get('/notifications/preferences', c.getNotificationPreferences);
router.put('/notifications/preferences', c.updateNotificationPreferences);

// Volunteer Blockout Dates
router.get('/volunteer/blockouts', getBlockoutDates);
router.post('/volunteer/blockouts', addBlockoutDate);
router.delete('/volunteer/blockouts/:id', deleteBlockoutDate);

// Pastoral Appointments / Summons ("Pastor wants to see you")
router.get('/pastoral-appointments', getMyPastoralAppointments);
router.post('/pastoral-appointments/:id/acknowledge', acknowledgeMyAppointment);

// Department Pre-Service Readiness Checklists
router.get('/departments/:departmentId/checklists/active', c.getActiveDepartmentChecklist);
router.post('/checklists/items/:itemId/toggle', c.toggleChecklistItemMember);

// Member Testimonies & Praise Reports
router.get('/testimonies', c.listMyTestimonies);
router.post('/testimonies', c.submitMyTestimony);

// Facility & Asset Whistleblower Reporting
router.get('/facility-incidents', c.listMyFacilityIncidents);
router.post('/facility-incidents', c.submitFacilityIncident);
router.post('/upload-photo', uploadFor('media'), upload.single('photo'), c.uploadPortalPhoto);

module.exports = router;



